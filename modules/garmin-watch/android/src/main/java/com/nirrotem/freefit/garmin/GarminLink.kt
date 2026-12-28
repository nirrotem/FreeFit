package com.nirrotem.freefit.garmin

import android.content.Context
import android.content.pm.PackageManager
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.garmin.android.connectiq.ConnectIQ
import com.garmin.android.connectiq.IQApp
import com.garmin.android.connectiq.IQDevice
import java.util.EnumMap
import java.util.EnumSet
import org.json.JSONObject

/**
 * The line to the FreeFit app on a Garmin watch.
 *
 * Garmin's SDK doesn't speak Bluetooth itself: it binds to the Garmin Connect app, which owns the
 * connection to the watch and passes messages on. A message is a whole state (the running timer,
 * or the day's workout; see src/domain/watchMessages.ts) and takes a second or two to arrive, so
 * only one is under way at a time, and of each kind only the newest waits behind it.
 *
 * A watch whose app opens mid-workout says hello and is answered from here with the last of each,
 * without waking JavaScript. Everything else it says (the sets ticked on it) is passed on.
 *
 * Everything runs on the main thread, which is also where the SDK calls back.
 */
class GarminLink(
  private val context: Context,
  appId: String,
  private val onStatus: (Map<String, Any?>) -> Unit,
  private val onMessage: (String) -> Unit,
) {
  /** What can be sent, the most urgent first. */
  enum class Kind(val id: String) {
    TIMER("timer"),
    PLAN("plan"),
    /** "Say hello again": to a watch app that was open before this one. */
    ASK("ask"),
  }

  private enum class State(val id: String) {
    OFF("off"),
    STARTING("starting"),
    READY("ready"),
    NO_GARMIN_CONNECT("no-garmin-connect"),
    OLD_GARMIN_CONNECT("old-garmin-connect"),
    ERROR("error"),
  }

  private val main = Handler(Looper.getMainLooper())
  private val app = IQApp(appId)
  private var sdk: ConnectIQ? = null
  private var state = State.OFF
  private var connectingSince = 0L

  private var devices: List<IQDevice> = emptyList()
  private val connected = mutableSetOf<Long>()
  /** The watch FreeFit was last heard from; until then, whichever is connected. */
  private var speaker: Long? = null

  /** The newest message of each kind. */
  private val latest = EnumMap<Kind, Map<String, Any?>>(Kind::class.java)
  /** The kinds whose newest message has not arrived yet. */
  private val pending = EnumSet.noneOf(Kind::class.java)
  /** Counts the sends, so a late answer about an old one is not taken for the current one's. */
  private var sending = 0
  private var underWay: Kind? = null
  private var failures = 0
  /** The last message's fate: null before the first, then "sending", "sent" or "failed". */
  private var delivery: String? = null
  /** The message format of the FreeFit app on the watch; 0 until it has been heard from. */
  private var appVersion = 0

  init {
    reset()
  }

  private fun reset() {
    latest.clear()
    latest[Kind.TIMER] = NO_TIMER
    latest[Kind.ASK] = mapOf("v" to 1, "ask" to 1)
    pending.clear()
    delivery = null
    appVersion = 0
  }

  fun start() = onMain {
    when (state) {
      State.STARTING -> {}
      State.READY -> refreshDevices()
      else -> connect()
    }
  }

  fun stop() = onMain {
    disconnect()
    reset()
    set(State.OFF)
  }

  fun send(kind: String, next: Map<String, Any?>) = onMain {
    val slot = Kind.entries.firstOrNull { it.id == kind } ?: return@onMain
    @Suppress("UNCHECKED_CAST")
    latest[slot] = forWatch(next) as Map<String, Any?>
    queue(slot)
  }

  fun ask() = onMain { queue(Kind.ASK) }

  private fun queue(kind: Kind) {
    pending.add(kind)
    failures = 0
    // Garmin Connect may have been installed, updated or restarted since the last try, or the
    // phone may have refused to start it.
    val stuck = state == State.STARTING && System.currentTimeMillis() - connectingSince > STUCK_MS
    if (state == State.READY) flush() else if (state != State.STARTING || stuck) connect()
  }

  // ---------------------------------------------------------------- connection

  private fun connect() {
    disconnect()
    // Checked here, because the SDK registers a receiver it never releases when it finds this out.
    if (!garminConnectInstalled()) return set(State.NO_GARMIN_CONNECT)
    connectingSince = System.currentTimeMillis()
    set(State.STARTING)
    try {
      val instance = ConnectIQ.getInstance(context, ConnectIQ.IQConnectType.WIRELESS)
      sdk = instance
      // No dialogs of the SDK's own: the settings screen says what is missing.
      instance.initialize(context, false, object : ConnectIQ.ConnectIQListener {
        override fun onSdkReady() = onMain {
          if (sdk !== instance) return@onMain
          set(State.READY)
          refreshDevices()
        }

        override fun onInitializeError(error: ConnectIQ.IQSdkErrorStatus) = onMain {
          if (sdk !== instance) return@onMain
          set(
            when (error) {
              ConnectIQ.IQSdkErrorStatus.GCM_NOT_INSTALLED -> State.NO_GARMIN_CONNECT
              ConnectIQ.IQSdkErrorStatus.GCM_UPGRADE_NEEDED -> State.OLD_GARMIN_CONNECT
              else -> State.ERROR
            },
          )
        }

        // Garmin Connect went away (updated, or killed by the phone). Android binds again when it
        // is back, which arrives as a new onSdkReady.
        override fun onSdkShutDown() = onMain {
          if (sdk !== instance) return@onMain
          connected.clear()
          interrupted()
          connectingSince = System.currentTimeMillis()
          set(State.STARTING)
        }
      })
    } catch (e: Exception) {
      Log.w(TAG, "Could not start the Connect IQ SDK", e)
      set(State.ERROR)
    }
  }

  private fun disconnect() {
    val old = sdk
    // Cleared first: the SDK reports its own shutdown to the listener above.
    sdk = null
    devices = emptyList()
    connected.clear()
    interrupted()
    if (old != null) runCatching { old.shutdown(context) }
  }

  private fun garminConnectInstalled() = try {
    context.packageManager.getPackageInfo(GARMIN_CONNECT, 0)
    true
  } catch (_: PackageManager.NameNotFoundException) {
    false
  }

  /** Every watch paired in Garmin Connect; nearly always one. */
  private fun refreshDevices() {
    val instance = sdk ?: return
    try {
      devices = instance.knownDevices.orEmpty()
      for (device in devices) {
        instance.registerForAppEvents(device, app) { from, _, data, _ -> received(from, data) }
        instance.registerForDeviceEvents(device) { changed, status -> deviceChanged(changed, status) }
        // The call above only reports a status the first time a device is registered.
        deviceChanged(device, instance.getDeviceStatus(device))
      }
      publish()
    } catch (e: Exception) {
      Log.w(TAG, "Could not list the watches", e)
      set(State.ERROR)
    }
  }

  private fun deviceChanged(device: IQDevice, status: IQDevice.IQDeviceStatus) {
    val isConnected = status == IQDevice.IQDeviceStatus.CONNECTED
    val changed = if (isConnected) connected.add(device.deviceIdentifier) else connected.remove(device.deviceIdentifier)
    if (!changed) return
    // The SDK forgets who was waiting for an answer when the watch goes out of range.
    if (!isConnected) interrupted()
    failures = 0
    publish()
    if (isConnected) flush()
  }

  // ---------------------------------------------------------------- messages

  private fun target(): IQDevice? {
    val near = devices.filter { it.deviceIdentifier in connected }
    return near.firstOrNull { it.deviceIdentifier == speaker } ?: near.firstOrNull()
  }

  private fun flush() {
    val instance = sdk ?: return
    val device = target() ?: return
    if (state != State.READY || underWay != null) return
    // An EnumSet runs in the order the kinds are declared in: the timer goes first.
    val kind = pending.firstOrNull() ?: return
    val id = ++sending
    underWay = kind
    pending.remove(kind)
    setDelivery("sending")
    // An answer that never comes must not block the line for good.
    main.postDelayed({ if (underWay != null && id == sending) answered(false, "no answer") }, ANSWER_MS)
    try {
      instance.sendMessage(device, app, latest.getValue(kind)) { _, _, status ->
        onMain { if (underWay != null && id == sending) answered(status == ConnectIQ.IQMessageStatus.SUCCESS, status.name) }
      }
    } catch (e: Exception) {
      Log.w(TAG, "Could not send to the watch", e)
      interrupted()
      setDelivery("failed")
      // The binding is dead: the next message starts a new one (see send).
      set(State.ERROR)
    }
  }

  /** The message under way won't be answered for: it (or a newer one of its kind) goes out again. */
  private fun interrupted() {
    underWay?.let { pending.add(it) }
    underWay = null
  }

  private fun answered(arrived: Boolean, how: String) {
    if (arrived) {
      underWay = null
      failures = 0
      setDelivery("sent")
      return flush()
    }
    Log.w(TAG, "The watch did not take a message: $how")
    failures++
    interrupted()
    if (failures < MAX_ATTEMPTS) {
      main.postDelayed({ flush() }, RETRY_MS)
    } else {
      // It goes out again when the watch is back in range, or with the next message.
      setDelivery("failed")
    }
  }

  private fun received(device: IQDevice, data: List<Any>?) {
    val said = data.orEmpty().filterIsInstance<Map<*, *>>().filter { it.containsKey("hello") || it.containsKey("do") }
    if (said.isEmpty()) return
    speaker = device.deviceIdentifier
    // The first watch app only said hello, with its version in it.
    said.firstNotNullOfOrNull { (it["v"] ?: it["hello"]) as? Number }?.let { appVersion = it.toInt() }
    // Hearing from the watch beats having been told it is away.
    connected.add(device.deviceIdentifier)
    publish()
    if (said.any { it.containsKey("hello") }) {
      // It has just opened, or lost track: what is running (or that nothing is) and the workout.
      pending.add(Kind.TIMER)
      if (latest.containsKey(Kind.PLAN)) pending.add(Kind.PLAN)
      failures = 0
    }
    // JSON, so that lists inside lists cross over to JavaScript as they are.
    for (message in said) onMessage(JSONObject(message).toString())
    flush()
  }

  /** JavaScript numbers arrive as doubles; the watch counts in whole 32-bit numbers. */
  private fun forWatch(value: Any?): Any? = when (value) {
    is Map<*, *> -> value.entries.associate { (k, v) -> k.toString() to forWatch(v) }
    is List<*> -> value.map { forWatch(it) }
    is Number -> value.toInt()
    else -> value
  }

  // ---------------------------------------------------------------- status

  private fun set(next: State) {
    if (state == next) return
    state = next
    publish()
  }

  private fun setDelivery(next: String) {
    if (delivery == next) return
    delivery = next
    publish()
  }

  private fun publish() {
    val shown = target() ?: devices.firstOrNull()
    onStatus(
      mapOf(
        "state" to state.id,
        "watch" to shown?.friendlyName,
        "connected" to connected.isNotEmpty(),
        "delivery" to delivery,
        "appVersion" to appVersion,
      ),
    )
  }

  private fun onMain(block: () -> Unit) {
    if (Looper.myLooper() == Looper.getMainLooper()) block() else main.post(block)
  }

  private companion object {
    /** Before the first timer. Without a time, so it doesn't stop a rest the watch started itself. */
    val NO_TIMER: Map<String, Any?> = mapOf("v" to 1, "stop" to 1)

    const val TAG = "GarminWatch"
    const val GARMIN_CONNECT = "com.garmin.android.apps.connectmobile"
    const val MAX_ATTEMPTS = 4
    const val RETRY_MS = 1500L
    const val ANSWER_MS = 12_000L
    const val STUCK_MS = 15_000L
  }
}
