package io.github.mrd0nut.orbita

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.webkit.WebView
import io.github.mrd0nut.orbita.vpn.Engine
import io.github.mrd0nut.orbita.vpn.Logs
import io.github.mrd0nut.orbita.vpn.VpnConsent
import io.github.mrd0nut.orbita.vpn.VpnController

class MainActivity : Activity() {
    companion object {
        private const val TAG = "Orbita"
    }

    private lateinit var consent: VpnConsent

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            Engine.ensure(this)
        } catch (e: Exception) {
            Logs.fail(TAG, "libbox setup failed", e)
        }
        consent = VpnConsent(this)
        setContentView(WebView(this))
        // Al recrearse (giro, proceso restaurado) no se repite la orden del intent original.
        if (savedInstanceState == null) handleIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        // El estado se lee del servicio en marcha (o «Sin proteger» si no lo hay).
        VpnController.refresh(this)
    }

    // Actividad exportada: no obedece a ninguna acción de otras apps. Conectar desde fuera de la
    // interfaz va por ConnectActivity (no exportada); DebugHook solo existe en la build debug.
    private fun handleIntent(intent: Intent?) {
        DebugHook.handle(this, intent, consent)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (consent.onActivityResult(requestCode, resultCode)) return
        super.onActivityResult(requestCode, resultCode, data)
    }
}
