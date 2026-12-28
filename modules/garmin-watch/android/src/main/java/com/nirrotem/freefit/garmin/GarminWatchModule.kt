package com.nirrotem.freefit.garmin

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The JavaScript face of [GarminLink]; src/watch/garmin.ts is its only user. */
class GarminWatchModule : Module() {
  private var link: GarminLink? = null

  override fun definition() = ModuleDefinition {
    Name("GarminWatch")

    Events("onStatus")

    /** Connect to the FreeFit app with this id on the paired watch. Safe to call again. */
    Function("start") { appId: String ->
      val context = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
      val current = link ?: GarminLink(context, appId) { sendEvent("onStatus", it) }.also { link = it }
      current.start()
    }

    Function("stop") {
      link?.stop()
      Unit
    }

    /** What the watch should show from now on; replaces a message still waiting to go out. */
    Function("send") { message: Map<String, Any?> ->
      link?.send(message)
      Unit
    }

    OnDestroy {
      link?.stop()
      link = null
    }
  }
}
