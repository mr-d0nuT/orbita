package io.github.mrd0nut.orbita.core

import org.json.JSONArray
import org.json.JSONObject

/** Opciones del túnel completo. Los valores por defecto son los de `config-ejemplo.json` (validado con sing-box 1.14.6). */
data class VpnOpts(
    val logLevel: String = "info",
    val mtu: Int = 9000,
    val testUrl: String = "https://www.gstatic.com/generate_204",
    val interval: String = "3m",
    val tolerance: Int = 50,
    val idleTimeout: String = "30m",
    val remoteDnsServer: String = "1.1.1.1",
)

/** Config de sondeo y, por cada servidor de entrada, el puerto local que le tocó (`null` = no representable). */
class ProbePlan(val json: String, val ports: List<Int?>)

/**
 * Traducción de [ShareLink] a configuración de sing-box 1.14.x.
 * Port fiel de `robot/singbox.mjs`: lo que no se puede representar con seguridad se descarta (`null`),
 * así un enlace hostil nunca rompe la configuración entera.
 */
object ConfigBuilder {
    private val SS_METHODS = setOf(
        "2022-blake3-aes-128-gcm", "2022-blake3-aes-256-gcm", "2022-blake3-chacha20-poly1305", "none",
        "aes-128-gcm", "aes-192-gcm", "aes-256-gcm", "chacha20-ietf-poly1305", "xchacha20-ietf-poly1305",
        "aes-128-ctr", "aes-192-ctr", "aes-256-ctr", "aes-128-cfb", "aes-192-cfb", "aes-256-cfb",
        "rc4-md5", "chacha20-ietf", "xchacha20",
    )
    private val VMESS_SECURITY = setOf("auto", "none", "zero", "aes-128-gcm", "chacha20-poly1305")
    private val UTLS_FP = setOf("chrome", "firefox", "edge", "safari", "360", "qq", "ios", "android", "random", "randomized")
    private const val B64URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    private val STD_B64 = Regex("^[A-Za-z0-9+/]+={0,2}$")
    private val SID = Regex("^([0-9a-fA-F]{2}){0,8}$")
    private val IPV4 = Regex("^[\\d.]+$")

    // ---- utilidades JSON (org.json exige envolver las listas a mano) ----

    private fun jo(vararg p: Pair<String, Any?>): JSONObject {
        val o = JSONObject()
        for ((k, v) in p) if (v != null) o.put(k, v)
        return o
    }

    private fun arr(items: Collection<Any?>): JSONArray {
        val a = JSONArray()
        for (i in items) a.put(i)
        return a
    }

    private fun truthy(v: String?) = v == "1" || v == "true"
    private fun list(v: String) = v.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    /** 43 caracteres base64url que decodifican a 32 bytes exactos (sin bits sobrantes no canónicos). */
    private fun validPbk(k: String?): Boolean {
        if (k == null || k.length != 43 || k.any { B64URL.indexOf(it) < 0 }) return false
        return (B64URL.indexOf(k.last()) and 0x3) == 0
    }

    /** SS-2022: cada clave (multiusuario `a:b:c`) es base64 estándar con relleno del largo exacto del método. */
    private fun validSs2022Key(method: String, password: String): Boolean {
        if (!method.startsWith("2022-blake3-")) return true
        val want = if (method == "2022-blake3-aes-128-gcm") 16 else 32
        return password.split(':').all { k ->
            k.length >= 4 && k.length % 4 == 0 && STD_B64.matches(k) &&
                k.length / 4 * 3 - k.takeLastWhile { it == '=' }.length == want
        }
    }

    private fun validSid(v: String) = SID.matches(v)

    // ---- piezas de la salida ----

    /** `undefined` en JS = [Result.none]; `null` en JS = [Result.bad]. */
    private class Tls(val json: JSONObject?, val bad: Boolean = false)

    private fun tlsOf(s: ShareLink): Tls {
        if (s.tls == "none") return Tls(null)
        val p = s.params
        val tls = jo("enabled" to true)
        val sni = s.sni?.takeIf { it.isNotEmpty() } ?: s.hostHeader?.takeIf { it.isNotEmpty() }
        if (sni != null) tls.put("server_name", sni)
        if (truthy(p["insecure"]) || truthy(p["allowInsecure"])) tls.put("insecure", true)
        p["alpn"]?.takeIf { it.isNotEmpty() }?.let { tls.put("alpn", arr(list(it))) }
        val fp = p["fp"]
        if (s.tls == "reality") {
            val sid = p["sid"] ?: ""
            if (!validPbk(p["pbk"]) || !validSid(sid)) return Tls(null, bad = true)
            tls.put("reality", jo("enabled" to true, "public_key" to p["pbk"], "short_id" to sid))
            tls.put("utls", jo("enabled" to true, "fingerprint" to if (fp in UTLS_FP) fp else "chrome"))
        } else if (fp in UTLS_FP && s.proto != "hysteria2") {
            tls.put("utls", jo("enabled" to true, "fingerprint" to fp))
        }
        return Tls(tls)
    }

    private class Transport(val json: JSONObject?, val bad: Boolean = false)

    private fun transportOf(s: ShareLink): Transport {
        val p = s.params
        val path = s.path?.takeIf { it.isNotEmpty() } ?: "/"
        return when (s.transport) {
            "tcp", "raw", "quic" -> if (p["headerType"] == "http") Transport(null, bad = true) else Transport(null)
            "ws" -> {
                val t = jo("type" to "ws", "path" to path)
                if (!s.hostHeader.isNullOrEmpty()) t.put("headers", jo("Host" to s.hostHeader))
                Transport(t)
            }
            "grpc" -> Transport(jo(
                "type" to "grpc",
                "service_name" to (p["serviceName"]?.takeIf { it.isNotEmpty() } ?: p["path"] ?: ""),
            ))
            "http", "h2" -> {
                val t = jo("type" to "http", "path" to path)
                if (!s.hostHeader.isNullOrEmpty()) t.put("host", arr(list(s.hostHeader)))
                Transport(t)
            }
            "httpupgrade" -> {
                val t = jo("type" to "httpupgrade", "path" to path)
                if (!s.hostHeader.isNullOrEmpty()) t.put("host", s.hostHeader)
                Transport(t)
            }
            else -> Transport(null, bad = true)
        }
    }

    /** Salida de sing-box para `s` con la etiqueta `tag`; `null` si no es representable. */
    fun outbound(s: ShareLink, tag: String): JSONObject? = try {
        build(s, tag)
    } catch (e: Exception) {
        null
    }

    private fun build(s: ShareLink, tag: String): JSONObject? {
        if (s.host.isEmpty() || s.port == 0) return null
        val p = s.params
        val base = arrayOf<Pair<String, Any?>>("tag" to tag, "server" to s.host, "server_port" to s.port)
        val o: JSONObject
        when (s.proto) {
            "vless" -> {
                val enc = p["encryption"]
                if (!enc.isNullOrEmpty() && enc != "none") return null
                // sing-box aborta toda la config con un flow desconocido: solo se admite el vacío y vision.
                val flow = p["flow"] ?: ""
                if (flow.isNotEmpty() && flow != "xtls-rprx-vision") return null
                o = jo("type" to "vless", *base, "uuid" to s.cred, "packet_encoding" to "xudp")
                if (flow.isNotEmpty()) o.put("flow", flow)
            }
            "vmess" -> {
                val security = (p["scy"]?.takeIf { it.isNotEmpty() } ?: p["security"]?.takeIf { it.isNotEmpty() }) ?: "auto"
                val aid = p["aid"]?.trim()?.toDoubleOrNull()?.takeIf { !it.isNaN() && it in 0.0..1e9 }?.toInt() ?: 0
                o = jo(
                    "type" to "vmess", *base, "uuid" to s.cred, "alter_id" to aid,
                    "security" to if (security in VMESS_SECURITY) security else "auto",
                )
            }
            "trojan" -> o = jo("type" to "trojan", *base, "password" to s.cred)
            "ss" -> {
                val i = s.cred.indexOf(':')
                if (i < 0) return null
                val method = s.cred.substring(0, i)
                if (method !in SS_METHODS) return null
                if (!validSs2022Key(method, s.cred.substring(i + 1))) return null
                val ss = jo("type" to "shadowsocks", *base, "method" to method, "password" to s.cred.substring(i + 1))
                val plugin = p["plugin"]
                if (!plugin.isNullOrEmpty()) {
                    val parts = java.net.URLDecoder.decode(plugin.replace("+", "%2B"), "UTF-8").split(';')
                    if (parts[0] != "obfs-local" && parts[0] != "v2ray-plugin") return null
                    ss.put("plugin", parts[0])
                    ss.put("plugin_opts", parts.drop(1).joinToString(";"))
                }
                return ss
            }
            "hysteria2" -> {
                val h = jo("type" to "hysteria2", *base, "password" to s.cred)
                val obfs = p["obfs"]
                if (!obfs.isNullOrEmpty()) {
                    if (obfs != "salamander" || p["obfs-password"].isNullOrEmpty()) return null
                    h.put("obfs", jo("type" to "salamander", "password" to (p["obfs-password"] ?: "")))
                }
                val tls = tlsOf(s)
                if (tls.bad || tls.json == null) return null
                h.put("tls", tls.json)
                return h
            }
            else -> return null
        }
        val tls = tlsOf(s)
        if (tls.bad) return null
        tls.json?.let { o.put("tls", it) }
        val transport = transportOf(s)
        if (transport.bad) return null
        transport.json?.let { o.put("transport", it) }
        return o
    }

    private fun isDomain(h: String) = !h.contains(':') && !IPV4.matches(h)

    /**
     * Túnel completo: tun + grupo `urltest` «auto» + DNS + reglas (como `config-ejemplo.json`).
     * Etiquetas `s-0`, `s-1`… en el orden de los representables; `auto` y `direct` reservadas.
     * @throws IllegalArgumentException si ningún servidor es representable.
     */
    fun vpn(servers: List<ShareLink>, opts: VpnOpts = VpnOpts()): String {
        val outs = ArrayList<JSONObject>()
        val domains = LinkedHashSet<String>()
        for (s in servers) {
            val o = outbound(s, "s-${outs.size}") ?: continue
            outs.add(o)
            if (isDomain(s.host)) domains.add(s.host.lowercase())
        }
        require(outs.isNotEmpty()) { "ningún servidor representable" }

        val dnsRules = ArrayList<JSONObject>()
        if (domains.isNotEmpty()) {
            dnsRules.add(jo("domain" to arr(domains), "action" to "route", "server" to "dns-local"))
        }
        val dns = jo(
            "servers" to arr(listOf(
                jo("type" to "local", "tag" to "dns-local"),
                jo(
                    "type" to "https", "tag" to "dns-remote", "server" to opts.remoteDnsServer,
                    "server_port" to 443, "path" to "/dns-query", "detour" to "auto",
                ),
            )),
            "rules" to arr(dnsRules),
            "final" to "dns-remote",
            "strategy" to "prefer_ipv4",
        )
        val tun = jo(
            "type" to "tun", "tag" to "tun-in",
            "address" to arr(listOf("172.19.0.1/30", "fdfe:dcba:9876::1/126")),
            "mtu" to opts.mtu, "auto_route" to true, "strict_route" to true, "stack" to "mixed",
        )
        val all = ArrayList<Any?>(outs)
        all.add(jo(
            "type" to "urltest", "tag" to "auto",
            "outbounds" to arr(outs.map { it.getString("tag") }),
            "url" to opts.testUrl, "interval" to opts.interval,
            "tolerance" to opts.tolerance, "idle_timeout" to opts.idleTimeout,
        ))
        all.add(jo("type" to "direct", "tag" to "direct"))
        val route = jo(
            "rules" to arr(listOf(
                jo("action" to "sniff"),
                jo("protocol" to "dns", "action" to "hijack-dns"),
                jo("ip_is_private" to true, "action" to "route", "outbound" to "direct"),
            )),
            "final" to "auto",
            "auto_detect_interface" to true,
            "default_domain_resolver" to jo("server" to "dns-local"),
        )
        return jo(
            "log" to jo("level" to opts.logLevel, "timestamp" to true),
            "dns" to dns,
            "inbounds" to arr(listOf(tun)),
            "outbounds" to arr(all),
            "route" to route,
        ).toString()
    }

    /**
     * Como [vpn], pero con red de seguridad: `check` valida la config (devuelve el mensaje de error o `null`;
     * en Android, `Libbox.checkConfig(json)` lanza si falla). Si falla, se bisecciona la lista de servidores
     * y se descartan los culpables, como `bisectValid` del robot.
     * @throws IllegalArgumentException si no sobrevive ninguno.
     */
    fun vpnChecked(servers: List<ShareLink>, check: (String) -> String?, opts: VpnOpts = VpnOpts()): String {
        var lastError: String? = null
        fun valid(list: List<ShareLink>): List<ShareLink> {
            if (list.isEmpty()) return list
            val err = check(vpn(list, opts))
            if (err == null) return list
            lastError = err
            if (list.size == 1) return emptyList()
            val mid = list.size / 2
            return valid(list.subList(0, mid)) + valid(list.subList(mid, list.size))
        }
        val usable = valid(servers.filter { outbound(it, "x") != null })
        require(usable.isNotEmpty()) { "ningún servidor pasa la comprobación: $lastError" }
        return vpn(usable, opts)
    }

    /**
     * Sin tun: una entrada `mixed` en 127.0.0.1:(basePort+i) por servidor representable, sin huecos de puertos,
     * y una regla entrada → salida. Para el Explorador (latencia y país de salida por proxy local).
     */
    fun probePlan(servers: List<ShareLink>, basePort: Int): ProbePlan {
        val inbounds = ArrayList<JSONObject>()
        val outbounds = ArrayList<JSONObject>()
        val rules = ArrayList<JSONObject>()
        val ports = ArrayList<Int?>()
        for (s in servers) {
            val i = inbounds.size
            val o = outbound(s, "out-$i")
            if (o == null) { ports.add(null); continue }
            val port = basePort + i
            require(basePort >= 1 && port <= 65535) { "puertos fuera de rango: $basePort + $i" }
            inbounds.add(jo("type" to "mixed", "tag" to "in-$i", "listen" to "127.0.0.1", "listen_port" to port))
            outbounds.add(o)
            rules.add(jo("inbound" to arr(listOf("in-$i")), "action" to "route", "outbound" to "out-$i"))
            ports.add(port)
        }
        val json = jo(
            "log" to jo("level" to "error"),
            "dns" to jo("servers" to arr(listOf(jo("type" to "local", "tag" to "local")))),
            "inbounds" to arr(inbounds),
            "outbounds" to arr(outbounds),
            "route" to jo("rules" to arr(rules), "default_domain_resolver" to jo("server" to "local")),
        ).toString()
        return ProbePlan(json, ports)
    }

    fun probe(servers: List<ShareLink>, basePort: Int): String = probePlan(servers, basePort).json
}
