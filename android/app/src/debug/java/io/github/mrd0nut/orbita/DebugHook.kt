package io.github.mrd0nut.orbita

import android.app.Activity
import android.content.Intent
import android.util.Log
import io.github.mrd0nut.orbita.vpn.ConnMeta
import io.github.mrd0nut.orbita.vpn.LaunchPolicy
import io.github.mrd0nut.orbita.vpn.VpnConsent
import io.github.mrd0nut.orbita.vpn.VpnController
import java.io.File

/**
 * SOLO en la build debug (src/debug): manejar la VPN desde adb para la prueba en emulador (Task 5),
 * sin interfaz. La build release lleva una versión vacía (src/release) y no hace caso a nada de esto.
 *
 *   adb shell am start -n io.github.mrd0nut.orbita/.MainActivity --es orbita.debug connect --es cc ES --es name Spain
 *   adb shell am start -n io.github.mrd0nut.orbita/.MainActivity --es orbita.debug connect-last
 *   adb shell am start -n io.github.mrd0nut.orbita/.MainActivity --es orbita.debug urltest
 *   adb shell am start -n io.github.mrd0nut.orbita/.MainActivity --es orbita.debug status
 *   adb shell am start -n io.github.mrd0nut.orbita/.MainActivity --es orbita.debug disconnect
 *
 * «connect» lee `debug-config.txt` de getExternalFilesDir(null) (/sdcard/Android/data/<paquete>/files/,
 * se puede hacer `adb push`) o, si no está, de filesDir. Si empieza por `{` es una config de sing-box
 * tal cual; si no, enlaces de compartición (uno por línea, `#` = comentario) que pasan por
 * VpnController.configFromLinks (vpnChecked + Libbox.checkConfig), el mismo camino que usará la interfaz.
 * Cada cambio de estado sale en `adb logcat -s OrbitaVpn` como `state phase=… cc=… ms=…`.
 */
object DebugHook {
    private const val TAG = "OrbitaDebug"
    const val EXTRA = "orbita.debug"
    const val FILE = "debug-config.txt"

    fun handle(activity: Activity, intent: Intent?, consent: VpnConsent): Boolean {
        val cmd = intent?.getStringExtra(EXTRA) ?: return false
        intent.removeExtra(EXTRA)
        // Relanzada desde Recientes con el intent original: no repetir la orden.
        if (LaunchPolicy.fromHistory(intent.flags)) return true
        Log.i(TAG, "orden: $cmd")
        when (cmd) {
            "connect" -> {
                val cc = intent.getStringExtra("cc")?.uppercase() ?: "ZZ"
                val meta = ConnMeta(cc, intent.getStringExtra("name") ?: cc)
                Thread {
                    val result = runCatching { buildConfig(activity) }
                    activity.runOnUiThread {
                        result.fold(
                            { consent.connect(it, meta) },
                            { e ->
                                Log.e(TAG, "config de depuración", e)
                                VpnController.reportError("Depuración: ${e.message}")
                            },
                        )
                    }
                }.start()
            }
            "connect-last" -> consent.connect(null, null)
            "disconnect" -> VpnController.stop(activity)
            "urltest" -> VpnController.urlTest()
            "status" -> {}
            else -> Log.w(TAG, "orden desconocida: $cmd")
        }
        Log.i(TAG, "estado: ${VpnController.refresh(activity)}")
        return true
    }

    private fun buildConfig(activity: Activity): String {
        val dirs = listOfNotNull(activity.getExternalFilesDir(null), activity.filesDir)
        val file = dirs.map { File(it, FILE) }.firstOrNull { it.isFile }
            ?: error("no existe $FILE en ${dirs.joinToString(" ni en ")}")
        val text = file.readText()
        if (text.trimStart().startsWith("{")) return text
        val links = text.lines().map { it.trim() }.filter { it.isNotEmpty() && !it.startsWith("#") }
        Log.i(TAG, "${links.size} enlaces en ${file.path}")
        return VpnController.configFromLinks(activity, links)
    }
}
