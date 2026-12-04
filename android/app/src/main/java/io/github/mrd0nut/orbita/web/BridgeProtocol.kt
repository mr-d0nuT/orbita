package io.github.mrd0nut.orbita.web

import io.github.mrd0nut.orbita.vpn.Phase
import io.github.mrd0nut.orbita.vpn.VpnState
import org.json.JSONArray
import org.json.JSONObject

// Protocolo del puente JS <-> nativo, sin clases de Android (se prueba en la JVM). Todo lo que llega de la
// página es dato no fiable: se valida tipo, tamaño y forma antes de tocar nada.

/** Mensajes que la interfaz puede mandar al nativo. */
sealed interface BridgeMsg {
    data class Connect(val cc: String, val name: String, val links: List<String>) : BridgeMsg
    data object Disconnect : BridgeMsg
    data object Status : BridgeMsg
    /** Gancho del Explorador (4b): lotes de enlaces para probar. */
    data class Explore(val cc: String?, val links: List<String>) : BridgeMsg
    data class OpenExternal(val url: String) : BridgeMsg
    data class Download(val name: String, val mime: String, val text: String) : BridgeMsg
    /** Respuesta a {t:'back'}: la página cerró algo (true) o no tenía nada abierto. */
    data class BackResult(val id: Long, val handled: Boolean) : BridgeMsg
}

object BridgeProtocol {
    const val ORIGIN_HOST = "appassets.androidplatform.net"
    const val ORIGIN = "https://$ORIGIN_HOST"
    const val PAGE_URL = "$ORIGIN/www/index.html"
    const val LISTENER_NAME = "NativeBridge"

    const val MAX_LINKS = 60
    const val MAX_LINK_CHARS = 4096
    const val MAX_DOWNLOAD_CHARS = 512 * 1024
    /** 60 enlaces de 4096 + sobrecarga de JSON; una descarga puede pesar más (hasta 512 KB). */
    const val MAX_MESSAGE_CHARS = MAX_DOWNLOAD_CHARS + 16 * 1024

    private val CC = Regex("^[A-Z]{2}$")
    private val FILE_NAME = Regex("^[A-Za-z0-9][A-Za-z0-9._ -]{0,79}$")
    private val MIME = Regex("^[A-Za-z0-9][A-Za-z0-9.+-]{0,60}/[A-Za-z0-9][A-Za-z0-9.+-]{0,60}$")

    fun backMessage(id: Long): String = """{"t":"back","id":$id}"""

    /** Solo la propia página de la app, por https, en el host exacto y sin puerto raro. */
    fun isTrustedOrigin(scheme: String?, host: String?, port: Int): Boolean =
        scheme == "https" && host == ORIGIN_HOST && (port == -1 || port == 443)

    /** `null` si el mensaje no es válido (se ignora). */
    fun parse(text: String?): BridgeMsg? {
        if (text == null || text.length > MAX_MESSAGE_CHARS) return null
        val o = try {
            JSONObject(text)
        } catch (e: Throwable) {
            // También StackOverflowError de un JSON anidado a propósito (`[[[[…`): nunca debe tumbar la app.
            return null
        }
        return when (o.optString("t", "")) {
            "disconnect" -> BridgeMsg.Disconnect
            "status" -> BridgeMsg.Status
            "backResult" -> BridgeMsg.BackResult(o.optLong("id", -1), o.optBoolean("handled", false))
            "connect" -> {
                val cc = ccOf(o.opt("cc")) ?: return null
                val links = linksOf(o.opt("links")) ?: return null
                BridgeMsg.Connect(cc, cleanName(o.opt("name")), links)
            }
            "explore" -> {
                val cc = if (o.has("cc")) (ccOf(o.opt("cc")) ?: return null) else null
                BridgeMsg.Explore(cc, linksOf(o.opt("links")) ?: return null)
            }
            "openExternal" -> {
                val url = o.opt("url") as? String ?: return null
                if (UrlPolicy.externalAllowed(url)) BridgeMsg.OpenExternal(url) else null
            }
            "download" -> {
                val name = o.opt("name") as? String ?: return null
                val mime = o.opt("mime") as? String ?: return null
                val body = o.opt("text") as? String ?: return null
                if (!FILE_NAME.matches(name) || name.contains("..") || !MIME.matches(mime) || body.length > MAX_DOWNLOAD_CHARS) return null
                BridgeMsg.Download(name, mime, body)
            }
            else -> null
        }
    }

    private fun ccOf(v: Any?): String? = (v as? String)?.takeIf { CC.matches(it) }

    /** Entre 1 y [MAX_LINKS] enlaces; los que no sean texto, vengan vacíos, enormes o con caracteres de control se descartan. */
    private fun linksOf(v: Any?): List<String>? {
        val arr = v as? JSONArray ?: return null
        if (arr.length() == 0 || arr.length() > MAX_LINKS) return null
        val out = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) {
            val s = arr.opt(i) as? String ?: continue
            if (s.isEmpty() || s.length > MAX_LINK_CHARS || s.any { it < ' ' || it == '\u007f' }) continue
            out.add(s)
        }
        return out.ifEmpty { null }
    }

    /** Nombre del país para la notificación: sin caracteres de control, corto. */
    fun cleanName(v: Any?): String =
        (v as? String).orEmpty().filter { it >= ' ' && it != '\u007f' }.trim().take(40)

    /** `{tag: "host:puerto"}` de las salidas `s-N` de la config, para que la interfaz sepa qué servidor es cada latencia. */
    fun tagsOf(configJson: String?): Map<String, String> {
        if (configJson.isNullOrBlank()) return emptyMap()
        return try {
            val outs = JSONObject(configJson).optJSONArray("outbounds") ?: return emptyMap()
            val m = LinkedHashMap<String, String>()
            for (i in 0 until outs.length()) {
                val o = outs.optJSONObject(i) ?: continue
                val tag = o.optString("tag", "")
                val server = o.optString("server", "")
                if (!tag.startsWith("s-") || server.isEmpty()) continue
                m[tag] = "$server:${o.optInt("server_port")}"
            }
            m
        } catch (e: Exception) {
            emptyMap()
        }
    }

    /** `{t:'state', …}` con lo que la interfaz necesita para pintar el estado real de la VPN. */
    fun encodeState(s: VpnState, tags: Map<String, String>): String {
        val delays = JSONObject()
        for ((k, v) in s.delays) delays.put(k, v)
        val tg = JSONObject()
        // Solo las etiquetas con latencia: no hace falta repetir todos los servidores en cada aviso.
        for ((k, v) in tags) if (s.delays.containsKey(k) || k == s.activeTag) tg.put(k, v)
        return JSONObject()
            .put("t", "state")
            .put("phase", phaseName(s.phase))
            .put("cc", s.cc ?: JSONObject.NULL)
            .put("activeTag", s.activeTag ?: JSONObject.NULL)
            .put("delays", delays)
            .put("tags", tg)
            .put("up", s.upBytes)
            .put("down", s.downBytes)
            .put("error", s.error ?: JSONObject.NULL)
            .toString()
    }

    fun phaseName(p: Phase): String = when (p) {
        Phase.Idle -> "idle"
        Phase.Connecting -> "connecting"
        Phase.Connected -> "connected"
        Phase.Error -> "error"
    }

    // Textos en español de los fallos que nacen en el puente (antes de llegar a la VPN).
    const val NO_VALID_SERVERS = "Ninguno de esos servidores sirve en Android. Prueba otro país o vuelve a intentarlo en un rato."
    const val BUSY_CONFIG = "No se pudo preparar la conexión. Prueba otra vez."
}

/**
 * Qué estados se cuentan a la página mientras ella espera una conexión que acaba de pedir.
 * Al empezar el intento se borra el error anterior (emite «Sin proteger» sin error): eso NO es el resultado
 * del intento y la página lo tomaría por un fallo (cancelaría «Conectando…»). Se retiene hasta que llegue
 * un resultado de verdad: conectando, conectado, error, o «sin proteger» con motivo (permiso denegado).
 */
class PushGate(private val clock: () -> Long = { System.currentTimeMillis() }) {
    private var since = 0L

    @Synchronized fun begin() { since = clock() }
    @Synchronized fun end() { since = 0L }

    @Synchronized fun allow(s: VpnState): Boolean {
        if (since == 0L) return true
        if (clock() - since > MAX_WAIT_MS) { since = 0L; return true }   // por si el resultado se perdiera
        // «Error» sin mensaje no es un resultado: es el borrado del error anterior y nunca debe cancelar el intento.
        val result = (s.phase != Phase.Idle && s.phase != Phase.Error) || s.error != null
        if (result) since = 0L
        return result
    }

    companion object {
        const val MAX_WAIT_MS = 90_000L
    }
}
