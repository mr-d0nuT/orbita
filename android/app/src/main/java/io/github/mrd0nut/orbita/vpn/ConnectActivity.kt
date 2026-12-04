package io.github.mrd0nut.orbita.vpn

import android.app.Activity
import android.content.Intent
import android.os.Bundle

/**
 * Trampolín invisible y NO exportado para «conectar con lo último» cuando hace falta el aviso de
 * permiso de VPN (lo abre el tile). Muestra el aviso del sistema, conecta si se acepta y se cierra.
 * Ninguna otra app puede lanzarla; fuera de Recientes y en su propia tarea.
 */
class ConnectActivity : Activity() {
    private companion object {
        const val KEY_WAITING = "waiting"
    }

    private lateinit var consent: VpnConsent
    private var waiting = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        consent = VpnConsent(this)
        if (savedInstanceState?.getBoolean(KEY_WAITING) == true) {
            // Recreada con el aviso del sistema abierto: la respuesta llegará a onActivityResult.
            waiting = true
            return
        }
        val launch = intent
        setIntent(Intent()) // orden consumida: nada que repetir
        if (!LaunchPolicy.shouldConnect(launch?.action, launch?.flags ?: 0, savedInstanceState != null)) {
            finish()
            return
        }
        waiting = consent.connect(null, null, askNotifications = false)
        if (!waiting) finish()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_WAITING, waiting)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (consent.onActivityResult(requestCode, resultCode)) {
            waiting = false
            finish()
            return
        }
        super.onActivityResult(requestCode, resultCode, data)
    }
}
