package io.github.mrd0nut.orbita.vpn

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.net.VpnService
import android.os.Build

/**
 * El aviso de permiso de VPN del sistema, desde la actividad. Primero se guarda la conexión y luego
 * se pide permiso; al volver con «Aceptar» se conecta con lo guardado (así funciona aunque la
 * actividad se haya recreado entretanto). «Cancelar» → «Sin proteger» con el motivo.
 */
class VpnConsent(private val activity: Activity) {
    companion object {
        const val REQUEST_VPN = 0x0b17
        const val REQUEST_NOTIFICATIONS = 0x0b18
        private const val TAG = "OrbitaVpn"
        @Volatile private var askedNotifications = false
    }

    /**
     * Conecta con [config]/[meta] (o con la última conexión guardada si son null), pidiendo antes el
     * permiso de VPN si hace falta. Devuelve true si quedó a la espera del aviso del sistema
     * (la respuesta llega a `onActivityResult`). [askNotifications]: pedir después el permiso de
     * notificaciones (no desde una actividad que se cierra enseguida).
     */
    fun connect(config: String?, meta: ConnMeta?, askNotifications: Boolean = true): Boolean {
        this.askNotifications = askNotifications
        if (config != null && meta != null) {
            try {
                LastConfig.save(activity, SavedConn(config, meta))
            } catch (e: Exception) {
                VpnController.reportError(Messages.engine(e.message))
                return false
            }
        }
        val intent = try {
            VpnService.prepare(activity)
        } catch (e: Exception) {
            Logs.fail(TAG, "prepare", e)
            VpnController.reportError(Messages.PERMISSION_MISSING)
            return false
        }
        if (intent == null) {
            startSaved()
            return false
        }
        return try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(intent, REQUEST_VPN)
            true
        } catch (e: Exception) {
            // Sin pantalla de permiso de VPN en este dispositivo.
            Logs.fail(TAG, "aviso de VPN", e)
            VpnController.consentDenied()
            false
        }
    }

    /** Llamar desde `onActivityResult`; devuelve true si era la respuesta al aviso de VPN. */
    fun onActivityResult(requestCode: Int, resultCode: Int): Boolean {
        if (requestCode != REQUEST_VPN) return false
        if (resultCode == Activity.RESULT_OK && VpnService.prepare(activity) == null) {
            startSaved()
        } else {
            VpnController.consentDenied()
        }
        return true
    }

    private var askNotifications = true

    private fun startSaved() {
        if (VpnController.startLast(activity) && askNotifications) askNotificationsOnce()
    }

    /** Android 13+: sin este permiso la notificación de la VPN no se ve. Una vez, tras conectar. */
    private fun askNotificationsOnce() {
        if (Build.VERSION.SDK_INT < 33 || askedNotifications) return
        askedNotifications = true
        if (activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            activity.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
        }
    }
}
