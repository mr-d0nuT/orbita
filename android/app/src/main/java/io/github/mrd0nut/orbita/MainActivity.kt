package io.github.mrd0nut.orbita

import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import io.github.mrd0nut.orbita.vpn.Engine
import io.github.mrd0nut.orbita.vpn.Logs
import io.github.mrd0nut.orbita.vpn.VpnConsent
import io.github.mrd0nut.orbita.vpn.VpnController
import io.github.mrd0nut.orbita.web.WebShell

class MainActivity : Activity() {
    companion object {
        private const val TAG = "Orbita"
    }

    private lateinit var consent: VpnConsent
    private lateinit var shell: WebShell

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            Engine.ensure(this)
        } catch (e: Exception) {
            Logs.fail(TAG, "libbox setup failed", e)
        }
        consent = VpnConsent(this)
        shell = WebShell(this, consent)
        setContentView(shell.root)
        shell.start()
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
        shell.onResume()
        // El estado se lee del servicio en marcha (o «Sin proteger» si no lo hay) y se le cuenta a la página.
        VpnController.refresh(this)
        shell.pushState()
    }

    override fun onPause() {
        shell.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        shell.destroy()
        super.onDestroy()
    }

    @Suppress("DEPRECATION", "OVERRIDE_DEPRECATION")
    override fun onBackPressed() {
        shell.onBack { super.onBackPressed() }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        shell.applyTheme()
    }

    // Actividad exportada: no obedece a ninguna acción de otras apps. Conectar desde fuera de la
    // interfaz va por ConnectActivity (no exportada); DebugHook solo existe en la build debug.
    private fun handleIntent(intent: Intent?) {
        DebugHook.handle(this, intent, consent)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (consent.onActivityResult(requestCode, resultCode)) { shell.pushState(); return }
        if (shell.onActivityResult(requestCode, resultCode, data)) return
        super.onActivityResult(requestCode, resultCode, data)
    }
}
