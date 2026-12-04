package io.github.mrd0nut.orbita.core

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.CodingErrorAction

/**
 * Enlace de compartir ya analizado (vless, vmess, ss, trojan, hysteria2).
 * Port fiel de `js/shared/links.js`: todo lo que llega de las fuentes es dato hostil;
 * se parsea y se descarta lo dudoso, nunca se «arregla».
 */
class ShareLink(
    val proto: String,
    val host: String,
    val port: Int,
    /** Credencial: uuid (vless/vmess), contraseña (trojan/hysteria2) o `método:contraseña` (ss). */
    val cred: String,
    /** `none`, `tls` o `reality`. */
    val tls: String,
    val sni: String?,
    val transport: String,
    val path: String?,
    val hostHeader: String?,
    val name: String,
    val raw: String,
    val params: Map<String, String>,
) {
    // Sin credenciales en logs.
    override fun toString() = "ShareLink($proto $host:$port)"

    companion object {
        const val MAX_LINE = 4096
        private val PROTOS = setOf("vless", "vmess", "ss", "trojan", "hysteria2")

        /** `null` si la línea no es un enlace válido y público; nunca lanza. */
        fun parse(line: String): ShareLink? = try {
            parseLine(line)
        } catch (e: Exception) {
            null
        }

        private fun parseLine(line: String): ShareLink? {
            val s = line.trim()
            if (s.isEmpty() || s.length > MAX_LINE) return null
            val sep = s.indexOf("://")
            if (sep <= 0) return null
            val scheme = s.substring(0, sep)
            if (!SCHEME.matches(scheme)) return null
            var proto = scheme.lowercase()
            if (proto == "hy2") proto = "hysteria2"
            if (proto !in PROTOS) return null
            val link = when (proto) {
                "vmess" -> parseVmess(s)
                "ss" -> parseSs(s)
                else -> parseUrlLike(s, proto)
            }
            return if (link != null && isPublicHost(link.host)) link else null
        }

        private val SCHEME = Regex("^[a-z0-9]+$", RegexOption.IGNORE_CASE)

        // ---- parsers ----

        private fun make(
            proto: String, host: String, port: Int, cred: String, tls: String, raw: String,
            params: Map<String, String>, name: String, sni: String? = null, transport: String = "tcp",
            path: String? = null, hostHeader: String? = null,
        ) = ShareLink(proto, host, port, cred, tls, sni, transport, path, hostHeader, name, raw, params)

        private fun parseVmess(line: String): ShareLink? {
            val json = b64decode(line.substring("vmess://".length).substringBefore('#')) ?: return null
            val o = try { JSONObject(json) } catch (e: Exception) { return null }
            val add = o.opt("add")
            val id = o.opt("id")
            if (!truthy(add) || !truthy(id)) return null
            val port = jsNumber(o.opt("port"))
            if (!validPort(port)) return null
            val params = LinkedHashMap<String, String>()
            val keys = o.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = o.opt(k)
                if (v == null || v == JSONObject.NULL || v is JSONObject || v is JSONArray) continue
                params[k] = jsString(v)
            }
            fun str(key: String): String? = o.opt(key).takeIf { truthy(it) }?.let { jsString(it) }
            return make(
                "vmess", jsString(add!!), port.toInt(), jsString(id!!),
                if (o.opt("tls") == "tls") "tls" else "none", line, params,
                name = if (o.has("ps")) jsString(o.opt("ps")!!) else "",
                sni = str("sni"), transport = str("net") ?: "tcp", path = str("path"), hostHeader = str("host"),
            )
        }

        private fun parseSs(line: String): ShareLink? {
            var rest = line.substring("ss://".length)
            var name = ""
            val hash = rest.indexOf('#')
            if (hash >= 0) { name = safeDecode(rest.substring(hash + 1)); rest = rest.substring(0, hash) }
            val q = rest.indexOf('?')
            val params = LinkedHashMap<String, String>()
            if (q >= 0) {
                params.putAll(parseQuery(rest.substring(q + 1)))
                rest = rest.substring(0, q)
            }
            rest = rest.removeSuffix("/")
            val cred: String?
            val hp: HostPort?
            val at = rest.lastIndexOf('@')
            if (at >= 0) {
                hp = splitHostPort(rest.substring(at + 1))
                val plain = safeDecode(rest.substring(0, at))
                cred = if (plain.contains(':')) plain else b64decode(plain)
            } else {
                val whole = b64decode(rest)
                val i = whole?.lastIndexOf('@') ?: -1
                if (whole == null || i < 0) return null
                cred = whole.substring(0, i)
                hp = splitHostPort(whole.substring(i + 1))
            }
            if (hp == null || cred.isNullOrEmpty() || !cred.contains(':') || !validPort(hp.port.toDouble())) return null
            return make("ss", hp.host, hp.port, cred, "none", line, params, name)
        }

        private fun parseUrlLike(line: String, proto: String): ShareLink? {
            // esquema://[usuario[:clave]@]host:puerto[/ruta][?consulta][#fragmento] (URL WHATWG, esquema no especial)
            var rest = line.substring(line.indexOf("://") + 3)
            var fragment = ""
            val h = rest.indexOf('#')
            if (h >= 0) { fragment = rest.substring(h + 1); rest = rest.substring(0, h) }
            var query = ""
            val qi = rest.indexOf('?')
            if (qi >= 0) { query = rest.substring(qi + 1); rest = rest.substring(0, qi) }
            val slash = rest.indexOf('/')
            val authority = if (slash >= 0) rest.substring(0, slash) else rest
            val at = authority.lastIndexOf('@')
            val userinfo = if (at >= 0) authority.substring(0, at) else ""
            val hostport = authority.substring(at + 1)

            val host: String
            val portText: String
            if (hostport.startsWith("[")) {
                val close = hostport.indexOf(']')
                if (close < 0) return null
                host = hostport.substring(1, close)
                val tail = hostport.substring(close + 1)
                portText = if (tail.isEmpty()) "" else if (tail.startsWith(":")) tail.substring(1) else return null
                if (!host.all { it.isDigit() || it in 'a'..'f' || it in 'A'..'F' || it == ':' || it == '.' }) return null
            } else {
                val colon = hostport.lastIndexOf(':')
                host = if (colon >= 0) hostport.substring(0, colon) else hostport
                portText = if (colon >= 0) hostport.substring(colon + 1) else ""
                if (host.any { it == ':' || it == '@' || it.isWhitespace() || it.code < 0x21 }) return null
            }
            if (host.isEmpty() || portText.isEmpty()) return null
            if (portText.length > 10 || !portText.all { it in '0'..'9' }) return null
            val port = portText.toLong()
            if (port !in 1..65535) return null

            val params = parseQuery(query)
            val colon = userinfo.indexOf(':')
            val user = safeDecode(if (colon >= 0) userinfo.substring(0, colon) else userinfo)
            val password = if (colon >= 0) userinfo.substring(colon + 1) else ""
            val cred = if (password.isNotEmpty()) "$user:${safeDecode(password)}" else user
            if (cred.isEmpty()) return null
            val security = params["security"]
            val tls = when {
                proto == "hysteria2" -> "tls"
                security == "reality" -> "reality"
                security == "tls" -> "tls"
                proto == "trojan" && security != "none" -> "tls"
                else -> "none"
            }
            return make(
                proto, host, port.toInt(), cred, tls, line, params, safeDecode(fragment),
                sni = (params["sni"] ?: "").ifEmpty { params["peer"] ?: "" }.ifEmpty { null },
                transport = (params["type"] ?: "").ifEmpty { if (proto == "hysteria2") "quic" else "tcp" },
                path = params["path"]?.ifEmpty { null },
                hostHeader = params["host"]?.ifEmpty { null },
            )
        }

        // ---- utilidades ----

        private class HostPort(val host: String, val port: Int)

        private val HOST_PORT = Regex("^(\\[[^\\]]+\\]|[^:\\s/?#@]+):(\\d{1,5})$")

        private fun splitHostPort(hp: String): HostPort? {
            val m = HOST_PORT.matchEntire(hp) ?: return null
            val h = m.groupValues[1]
            return HostPort(if (h.startsWith("[")) h.substring(1, h.length - 1) else h, m.groupValues[2].toInt())
        }

        private fun validPort(n: Double) = !n.isNaN() && n == Math.floor(n) && n >= 1 && n <= 65535

        private fun truthy(v: Any?): Boolean = when (v) {
            null, JSONObject.NULL -> false
            is String -> v.isNotEmpty()
            is Boolean -> v
            is Number -> v.toDouble().let { it != 0.0 && !it.isNaN() }
            else -> true
        }

        private fun jsString(v: Any): String = when (v) {
            is Double -> if (v == Math.floor(v) && Math.abs(v) < 1e15) v.toLong().toString() else v.toString()
            is Float -> jsString(v.toDouble())
            else -> v.toString()
        }

        private val JS_NUMBER = Regex("^[+-]?(\\d+\\.?\\d*|\\.\\d+)([eE][+-]?\\d+)?$")

        private fun jsNumber(v: Any?): Double = when (v) {
            null -> Double.NaN
            JSONObject.NULL -> 0.0
            is Number -> v.toDouble()
            is Boolean -> if (v) 1.0 else 0.0
            is String -> v.trim().let { if (it.isEmpty()) 0.0 else if (JS_NUMBER.matches(it)) it.toDouble() else Double.NaN }
            else -> Double.NaN
        }

        /** `URLSearchParams`: `+` = espacio, `%XX` tolerante, el último duplicado gana. */
        private fun parseQuery(q: String): Map<String, String> {
            val out = LinkedHashMap<String, String>()
            if (q.isEmpty()) return out
            for (pair in q.split('&')) {
                if (pair.isEmpty()) continue
                val eq = pair.indexOf('=')
                val k = pair.substring(0, if (eq >= 0) eq else pair.length)
                val v = if (eq >= 0) pair.substring(eq + 1) else ""
                out[pctDecode(k.replace('+', ' '), false)!!] = pctDecode(v.replace('+', ' '), false)!!
            }
            return out
        }

        private fun safeDecode(s: String): String = pctDecode(s, true) ?: s

        /** `strict` = `decodeURIComponent` (null si está mal formado); si no, tolerante como WHATWG. */
        private fun pctDecode(s: String, strict: Boolean): String? {
            if (s.indexOf('%') < 0) return s
            val sb = StringBuilder()
            val pending = ByteArrayOutputStream()
            fun flush(): Boolean {
                if (pending.size() == 0) return true
                val bytes = pending.toByteArray()
                pending.reset()
                if (strict) {
                    try {
                        val dec = Charsets.UTF_8.newDecoder()
                            .onMalformedInput(CodingErrorAction.REPORT).onUnmappableCharacter(CodingErrorAction.REPORT)
                        sb.append(dec.decode(ByteBuffer.wrap(bytes)))
                    } catch (e: CharacterCodingException) {
                        return false
                    }
                } else {
                    sb.append(String(bytes, Charsets.UTF_8))
                }
                return true
            }
            var i = 0
            while (i < s.length) {
                val c = s[i]
                if (c == '%') {
                    val hi = if (i + 1 < s.length) hexVal(s[i + 1]) else -1
                    val lo = if (i + 2 < s.length) hexVal(s[i + 2]) else -1
                    if (hi >= 0 && lo >= 0) {
                        pending.write(hi * 16 + lo)
                        i += 3
                        continue
                    }
                    if (strict) return null
                    if (!flush()) return null
                    sb.append('%')
                    i++
                } else {
                    if (!flush()) return null
                    sb.append(c)
                    i++
                }
            }
            if (!flush()) return null
            return sb.toString()
        }

        private fun hexVal(c: Char): Int = when (c) {
            in '0'..'9' -> c - '0'
            in 'a'..'f' -> c - 'a' + 10
            in 'A'..'F' -> c - 'A' + 10
            else -> -1
        }

        private const val B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

        /** Como `atob` tolerante + `TextDecoder`: acepta url-safe y sin relleno; `null` si no es base64. */
        internal fun b64decode(str: String): String? {
            var s = str.filter { !it.isWhitespace() }.replace('-', '+').replace('_', '/')
            while (s.length % 4 != 0) s += '='
            var end = s.length
            while (end > 0 && s[end - 1] == '=') end--
            if (s.length - end > 2) return null
            val body = s.substring(0, end)
            if (body.length % 4 == 1) return null
            val out = ByteArrayOutputStream()
            var acc = 0
            var bits = 0
            for (ch in body) {
                val v = B64.indexOf(ch)
                if (v < 0) return null
                acc = (acc shl 6) or v
                bits += 6
                if (bits >= 8) {
                    bits -= 8
                    out.write((acc shr bits) and 0xff)
                    acc = acc and ((1 shl bits) - 1)
                }
            }
            return String(out.toByteArray(), Charsets.UTF_8)
        }

        // ---- hosts: IP pública o nombre DNS válido y no local ----

        private val V4 = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$")

        private fun v4num(h: String): Long? {
            val m = V4.matchEntire(h) ?: return null
            val p = m.groupValues.drop(1).map { it.toLong() }
            return if (p.any { it > 255 }) null else ((p[0] * 256 + p[1]) * 256 + p[2]) * 256 + p[3]
        }

        private fun inV4(n: Long, base: String, bits: Int): Boolean {
            val b = v4num(base)!!
            return n >= b && n < b + (1L shl (32 - bits))
        }

        private fun publicV4(n: Long) = !(
            inV4(n, "0.0.0.0", 8) || inV4(n, "10.0.0.0", 8) || inV4(n, "100.64.0.0", 10) || inV4(n, "127.0.0.0", 8) ||
                inV4(n, "169.254.0.0", 16) || inV4(n, "172.16.0.0", 12) || inV4(n, "192.0.0.0", 24) ||
                inV4(n, "192.168.0.0", 16) || inV4(n, "198.18.0.0", 15) || inV4(n, "224.0.0.0", 4) ||
                inV4(n, "240.0.0.0", 4)
            )

        private val V6_CHARS = Regex("^[0-9a-f:.]+$")
        private val V6_MAPPED = Regex("^(?:0{0,4}:){0,5}:?(?:ffff:)?(\\d{1,3}(?:\\.\\d{1,3}){3})$")
        private val V6_MAPPED_HEX = Regex("^(?:0{0,4}:){0,5}:?ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$")

        private fun publicV6(h: String): Boolean {
            val a = h.lowercase()
            if (a.length > 45 || !V6_CHARS.matches(a) || !a.contains(':') || a.contains(":::")) return false
            if (a == "::" || a == "::1") return false
            V6_MAPPED.matchEntire(a)?.let { m -> val n = v4num(m.groupValues[1]); return n != null && publicV4(n) }
            // ::ffff:a00:1 (la forma hexadecimal de un v4 mapeado): se mira el v4 que lleva dentro.
            V6_MAPPED_HEX.matchEntire(a)?.let { m ->
                val hi = m.groupValues[1].toLong(16)
                val lo = m.groupValues[2].toLong(16)
                return publicV4(hi * 65536 + lo)
            }
            val first: Long = if (a.startsWith(":")) 0 else {
                val head = a.split(':')[0].ifEmpty { "0" }
                val digits = head.takeWhile { hexVal(it) >= 0 }
                if (digits.isEmpty()) return false
                digits.toLong(16)
            }
            if ((first and 0xfe00) == 0xfc00L) return false   // fc00::/7 local única
            if ((first and 0xffc0) == 0xfe80L) return false   // fe80::/10 enlace local
            if ((first and 0xff00) == 0xff00L) return false   // ff00::/8 multidifusión
            return true
        }

        private val LOCAL_TLD = Regex("\\.(?:local|localhost|localdomain|internal|intranet|lan|home|corp|arpa)$", RegexOption.IGNORE_CASE)
        private val LABEL = Regex("^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$", RegexOption.IGNORE_CASE)
        private val DIGITS_ONLY = Regex("^[\\d.]+$")
        private val DISGUISED = Regex("^(?:\\d+|0x[0-9a-f]+)$", RegexOption.IGNORE_CASE)

        /** `true` si `host` es una IP pública o un nombre DNS válido que no sea local. */
        fun isPublicHost(host: String): Boolean {
            if (host.isEmpty() || host.length > 253) return false
            if (host.contains(':')) return publicV6(host)
            if (DIGITS_ONLY.matches(host)) return v4num(host)?.let { publicV4(it) } ?: false
            val labels = host.removeSuffix(".").split('.')
            if (labels.size < 2 || !labels.all { LABEL.matches(it) }) return false
            if (DISGUISED.matches(labels.last())) return false
            return !LOCAL_TLD.containsMatchIn(host)
        }
    }
}
