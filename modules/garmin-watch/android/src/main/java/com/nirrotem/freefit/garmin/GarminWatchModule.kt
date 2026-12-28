package com.nirrotem.freefit.garmin

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The JavaScript face of [GarminLink]; src/watch/garmin.ts is its only user. */
class GarminWatchModule : Module() {
  private var link: GarminLink? = null

  override fun definition() = ModuleDefinition {
    Name("GarminWatch")

    Events("onStatus", "onMessage")

    /** Connect to the FreeFit app with this id on the paired watch. Safe to call again. */
    Function("start") { appId: String ->
      val context = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
      val current = link ?: GarminLink(
        context,
        appId,
        onStatus = { sendEvent("onStatus", it) },
        onMessage = { sendEvent("onMessage", mapOf("json" to it)) },
      ).also { link = it }
      current.start()
    }

    Function("stop") {
      link?.stop()
      Unit
    }

    /** What the watch should show from now on; replaces a message of its kind still waiting to go out. */
    Function("send") { kind: String, message: Map<String, Any?> ->
      link?.send(kind, message)
      Unit
    }

    /** Have the watch say hello again. */
    Function("ask") {
      link?.ask()
      Unit
    }

    OnDestroy {
      link?.stop()
      link = null
    }
  }
}
