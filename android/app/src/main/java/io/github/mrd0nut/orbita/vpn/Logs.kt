package io.github.mrd0nut.orbita.vpn

import android.util.Log
import io.github.mrd0nut.orbita.BuildConfig

/**
 * Logcat sin datos de los servidores en release: los mensajes de excepción y de libbox pueden llevar
 * hosts e IPs, así que solo salen en la build debug. En release queda una línea genérica (qué falló
 * y el tipo de excepción).
 */
internal object Logs {
    fun fail(tag: String, what: String, e: Throwable? = null) {
        if (BuildConfig.DEBUG) {
            Log.w(tag, what, e)
        } else {
            Log.w(tag, if (e == null) what else "$what (${e.javaClass.simpleName})")
        }
    }

    /** Solo en debug (detalle que puede llevar hosts, IPs o texto de libbox). */
    inline fun debug(tag: String, message: () -> String) {
        if (BuildConfig.DEBUG) Log.d(tag, message())
    }
}
