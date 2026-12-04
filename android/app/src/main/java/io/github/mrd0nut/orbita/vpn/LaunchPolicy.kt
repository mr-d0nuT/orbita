package io.github.mrd0nut.orbita.vpn

/**
 * Cuándo una actividad puede conectar la VPN por intent (lógica pura, probada en la JVM).
 * Solo ConnectActivity (no exportada: solo la propia app, p. ej. el tile) acepta la orden, y solo en
 * un lanzamiento nuevo: ni al recrearse ni cuando Android la relanza desde Recientes con el intent
 * original (eso reconectaría sin que nadie lo pidiera).
 */
object LaunchPolicy {
    const val ACTION_CONNECT_LAST = "io.github.mrd0nut.orbita.CONNECT_LAST"

    /** = `Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY` (copiado para poder probarlo sin Android). */
    const val FLAG_LAUNCHED_FROM_HISTORY = 0x00100000

    fun fromHistory(flags: Int): Boolean = (flags and FLAG_LAUNCHED_FROM_HISTORY) != 0

    fun shouldConnect(action: String?, flags: Int, restored: Boolean): Boolean =
        action == ACTION_CONNECT_LAST && !restored && !fromHistory(flags)
}
