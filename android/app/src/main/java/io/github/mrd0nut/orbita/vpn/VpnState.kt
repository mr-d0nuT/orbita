package io.github.mrd0nut.orbita.vpn

import org.json.JSONObject

// Lógica pura del estado de la VPN: sin clases de Android ni de libbox, para poder probarla en la JVM.

enum class Phase { Idle, Connecting, Connected, Error }

/** País de la conexión: código ISO de dos letras y nombre para mostrar («ES», «España»). */
data class ConnMeta(val cc: String, val countryName: String)

data class VpnState(
    val phase: Phase = Phase.Idle,
    val cc: String? = null,
    /** Salida que usa ahora el grupo `urltest` «auto» (`s-0`, `s-1`…). */
    val activeTag: String? = null,
    /** Latencia por etiqueta de salida, en ms; solo las medidas (0 = sin medir no entra). */
    val delays: Map<String, Int> = emptyMap(),
    val upBytes: Long = 0,
    val downBytes: Long = 0,
    /** Mensaje legible en español del último fallo; `null` si no hay. */
    val error: String? = null,
)

/**
 * Lo que le pasa a la VPN. Los eventos que vienen de una operación del servicio llevan el `seq`
 * del arranque al que pertenecen: si entretanto hubo otro arranque o una parada, se ignoran.
 */
sealed interface VpnEvent {
    data class StartRequested(val meta: ConnMeta) : VpnEvent
    data object StopRequested : VpnEvent
    /** `VpnService.prepare()` ≠ null al arrancar (o openTun sin permiso). */
    data class PermissionMissing(val seq: Long) : VpnEvent
    /** El usuario pulsó «Cancelar» en el aviso del sistema. */
    data object PermissionDenied : VpnEvent
    /** `onRevoke`: otra VPN tomó el control o se retiró el permiso. */
    data object Revoked : VpnEvent
    data class EngineStarted(val seq: Long) : VpnEvent
    data class EngineFailed(val seq: Long, val detail: String?) : VpnEvent
    /** Se pidió conectar pero no se pudo ni empezar (sin config guardada, ningún servidor válido…). */
    data class Rejected(val message: String) : VpnEvent
    data class Timeout(val seq: Long) : VpnEvent
    /** El servicio desapareció sin que nadie lo parase (Android lo destruyó). */
    data class ServiceGone(val seq: Long) : VpnEvent
    data class Groups(val seq: Long, val activeTag: String?, val delays: Map<String, Int>) : VpnEvent
    data class Traffic(val seq: Long, val up: Long, val down: Long) : VpnEvent
    /** Empieza un intento nuevo desde la interfaz: el error viejo ya no cuenta (así un fallo igual después es un suceso nuevo). */
    data object ClearError : VpnEvent
}

/** Estado + número de arranque vigente. */
data class Machine(val state: VpnState = VpnState(), val seq: Long = 0)

object Messages {
    const val PERMISSION_MISSING =
        "Android no ha dado permiso a Órbita para crear la VPN. Pulsa conectar y acepta el aviso del sistema."
    const val PERMISSION_DENIED =
        "Has cancelado el permiso de VPN. Sin él, Órbita no puede proteger la conexión."
    const val REVOKED =
        "Otra VPN ha tomado el control o se retiró el permiso. Órbita se ha desconectado."
    const val TIMEOUT =
        "La conexión tardó demasiado en arrancar. Prueba otra vez o elige otro país."
    const val GONE = "La conexión se cerró de forma inesperada."
    const val NO_CONFIG = "Todavía no hay ninguna conexión guardada: abre Órbita y elige un país."
    private const val ENGINE = "No se pudo arrancar la conexión"

    fun engine(detail: String?): String {
        val d = detail?.trim()?.replace(Regex("\\s+"), " ")?.take(200)
        return if (d.isNullOrEmpty()) "$ENGINE." else "$ENGINE: $d"
    }
}

object VpnStates {
    /** Tiempo máximo en «Conectando…» antes de darlo por fallido. */
    const val CONNECT_TIMEOUT_MS = 60_000L
    /** Margen para que el servicio llegue a crearse tras `startForegroundService`. */
    const val SERVICE_GRACE_MS = 15_000L

    fun reduce(m: Machine, e: VpnEvent): Machine {
        val s = m.state
        fun current(seq: Long) = seq == m.seq
        fun next(state: VpnState) = Machine(state, m.seq + 1)
        return when (e) {
            is VpnEvent.StartRequested -> next(VpnState(Phase.Connecting, cc = e.meta.cc))
            VpnEvent.StopRequested -> next(VpnState(Phase.Idle))
            is VpnEvent.PermissionMissing ->
                if (current(e.seq)) next(VpnState(Phase.Idle, error = Messages.PERMISSION_MISSING)) else m
            VpnEvent.PermissionDenied ->
                if (s.phase == Phase.Connected) m else next(VpnState(Phase.Idle, error = Messages.PERMISSION_DENIED))
            VpnEvent.Revoked -> next(VpnState(Phase.Idle, error = Messages.REVOKED))
            is VpnEvent.EngineStarted ->
                if (current(e.seq) && s.phase == Phase.Connecting) m.copy(state = s.copy(phase = Phase.Connected, error = null)) else m
            is VpnEvent.EngineFailed ->
                if (current(e.seq) && (s.phase == Phase.Connecting || s.phase == Phase.Connected)) {
                    next(VpnState(Phase.Error, cc = s.cc, error = Messages.engine(e.detail)))
                } else m
            is VpnEvent.Rejected ->
                // Si ya hay túnel, sigue en pie: solo se informa del fallo.
                if (s.phase == Phase.Connected) m.copy(state = s.copy(error = e.message))
                else next(VpnState(Phase.Error, error = e.message))
            is VpnEvent.Timeout ->
                if (current(e.seq) && s.phase == Phase.Connecting) next(VpnState(Phase.Error, cc = s.cc, error = Messages.TIMEOUT)) else m
            is VpnEvent.ServiceGone ->
                if (current(e.seq) && (s.phase == Phase.Connecting || s.phase == Phase.Connected)) {
                    next(VpnState(Phase.Idle, error = Messages.GONE))
                } else m
            is VpnEvent.Groups ->
                if (current(e.seq) && s.phase == Phase.Connected) m.copy(state = s.copy(activeTag = e.activeTag, delays = e.delays)) else m
            VpnEvent.ClearError ->
                if ((s.phase == Phase.Idle || s.phase == Phase.Error) && s.error != null) m.copy(state = VpnState(Phase.Idle)) else m
            is VpnEvent.Traffic ->
                if (current(e.seq) && s.phase == Phase.Connected) m.copy(state = s.copy(upBytes = e.up, downBytes = e.down)) else m
        }
    }

    /**
     * Al volver a la app (o al mostrarse el tile) se contrasta el estado con el servicio real:
     * si el estado dice «Conectado» pero el servicio no vive, la verdad es «Sin proteger».
     * «Conectando» solo se da por muerto pasado [SERVICE_GRACE_MS] (el servicio tarda en crearse).
     */
    fun reconcile(m: Machine, serviceAlive: Boolean, connectingForMs: Long): Machine {
        if (serviceAlive) return m
        return when (m.state.phase) {
            Phase.Connected -> Machine(VpnState(Phase.Idle, error = Messages.GONE), m.seq + 1)
            Phase.Connecting ->
                if (connectingForMs > SERVICE_GRACE_MS) Machine(VpnState(Phase.Idle, error = Messages.GONE), m.seq + 1) else m
            else -> m
        }
    }

    /** Traduce el fallo de `startOrReloadService`: la falta de permiso no es un error del motor. */
    fun startFailure(seq: Long, message: String?): VpnEvent {
        val msg = message ?: ""
        return if (msg.contains("missing vpn permission") || msg.contains("not prepared or is revoked")) {
            VpnEvent.PermissionMissing(seq)
        } else {
            VpnEvent.EngineFailed(seq, message)
        }
    }
}

/** Grupo de salidas tal como lo cuenta libbox (`OutboundGroup`), sin depender de sus clases. */
data class GroupInfo(val tag: String, val type: String, val selected: String?, val items: List<Pair<String, Int>>)

object GroupsView {
    const val AUTO = "auto"

    /** Salida activa = la elegida por el grupo «auto» (o el primer `urltest`); latencias > 0 de todos los grupos. */
    fun summarize(groups: List<GroupInfo>): Pair<String?, Map<String, Int>> {
        val main = groups.firstOrNull { it.tag == AUTO } ?: groups.firstOrNull { it.type == "urltest" }
        val delays = LinkedHashMap<String, Int>()
        for (g in groups) for ((tag, ms) in g.items) if (ms > 0) delays[tag] = ms
        return main?.selected?.takeIf { it.isNotEmpty() } to delays
    }
}

object NotificationText {
    /** «ES» → 🇪🇸 (dos indicadores regionales); cualquier otra cosa → "". */
    fun flag(cc: String?): String {
        val c = cc?.trim()?.uppercase() ?: return ""
        if (c.length != 2 || c.any { it !in 'A'..'Z' }) return ""
        val sb = StringBuilder()
        for (ch in c) sb.appendCodePoint(0x1F1E6 + (ch - 'A'))
        return sb.toString()
    }

    private fun place(state: VpnState, meta: ConnMeta?): String {
        val cc = state.cc ?: meta?.cc
        val name = meta?.countryName?.takeIf { it.isNotBlank() } ?: cc ?: ""
        return listOf(flag(cc), name).filter { it.isNotEmpty() }.joinToString(" ")
    }

    fun activeDelay(state: VpnState): Int? = state.activeTag?.let { state.delays[it] }?.takeIf { it > 0 }

    /** Título de la notificación (Android ya antepone «Órbita» en la cabecera). */
    fun title(state: VpnState, meta: ConnMeta?): String {
        val where = place(state, meta)
        return when (state.phase) {
            Phase.Connected -> {
                val head = if (where.isEmpty()) "Conectado" else "Conectado desde $where"
                activeDelay(state)?.let { "$head · $it ms" } ?: head
            }
            Phase.Connecting -> if (where.isEmpty()) "Conectando…" else "Conectando con $where…"
            Phase.Error -> "Error de conexión"
            Phase.Idle -> "Sin proteger"
        }
    }

    /** La línea completa, como la lee el usuario: «Órbita · Conectado desde 🇪🇸 España · 85 ms». */
    fun full(state: VpnState, meta: ConnMeta?): String = "Órbita · " + title(state, meta)

    /** Subtítulo corto del tile de Ajustes rápidos. */
    fun tileSubtitle(state: VpnState, meta: ConnMeta?): String = when (state.phase) {
        Phase.Connected -> {
            val where = place(state, meta)
            activeDelay(state)?.let { if (where.isEmpty()) "$it ms" else "$where · $it ms" } ?: where.ifEmpty { "Conectado" }
        }
        Phase.Connecting -> "Conectando…"
        Phase.Error -> "Error"
        Phase.Idle -> "Sin proteger"
    }
}

/** Última conexión (config + país), para que el tile y la VPN siempre activa puedan reconectar. */
class SavedConn(val config: String, val meta: ConnMeta) {
    fun encode(): String = JSONObject()
        .put("v", 1).put("cc", meta.cc).put("name", meta.countryName).put("config", config).toString()

    companion object {
        fun decode(text: String): SavedConn? = try {
            val o = JSONObject(text)
            val config = o.getString("config")
            if (config.isBlank()) null else SavedConn(config, ConnMeta(o.optString("cc", ""), o.optString("name", "")))
        } catch (e: Exception) {
            null
        }
    }
}
