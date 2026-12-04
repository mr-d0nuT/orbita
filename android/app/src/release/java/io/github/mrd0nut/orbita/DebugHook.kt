package io.github.mrd0nut.orbita

import android.app.Activity
import android.content.Intent
import io.github.mrd0nut.orbita.vpn.VpnConsent

/** En release no hay gancho de depuración: ninguna orden por intent maneja la VPN (ver src/debug). */
object DebugHook {
    @Suppress("UNUSED_PARAMETER")
    fun handle(activity: Activity, intent: Intent?, consent: VpnConsent): Boolean = false
}
