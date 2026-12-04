package io.github.mrd0nut.orbita.core

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ConfigBuilderTest {
    private val pbk = "BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc"

    private fun fixtureLines(): List<String> {
        val stream = javaClass.classLoader!!.getResourceAsStream("links.txt")
            ?: error("links.txt no está en el classpath de test")
        return stream.bufferedReader().readLines().filter { it.isNotBlank() && !it.startsWith("#") }
    }

    private fun fixtureLinks(): List<ShareLink> = fixtureLines().mapNotNull { ShareLink.parse(it) }

    private fun out(line: String, tag: String = "t"): JSONObject? =
        ShareLink.parse(line)?.let { ConfigBuilder.outbound(it, tag) }

    private fun outFixture(prefix: String): JSONObject {
        val line = fixtureLines().first { it.startsWith(prefix) }
        return out(line) ?: error("sin salida para $prefix")
    }

    private fun reality(extra: String) =
        "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=reality&pbk=$pbk$extra#r"

    // ---- parseo ----

    @Test fun fixtureParsesEightLinksAndDropsGarbageAndOversized() {
        val lines = fixtureLines()
        assertEquals(10, lines.size)
        val parsed = lines.map { ShareLink.parse(it) }
        assertEquals(8, parsed.count { it != null })
        assertNull("línea inválida", parsed[8])
        assertNull("línea de ${lines[9].length} caracteres", parsed[9])
        assertTrue(lines[9].length > 4096)
    }

    @Test fun lineOf5000CharsIsNull() {
        val long = "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls#" + "A".repeat(5000)
        assertNull(ShareLink.parse(long))
    }

    @Test fun lengthLimitIsExactly4096() {
        val base = "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls#"
        assertNotNull(ShareLink.parse(base + "A".repeat(4096 - base.length)))
        assertNull(ShareLink.parse(base + "A".repeat(4097 - base.length)))
    }

    @Test fun schemeIsCaseInsensitiveAndHy2IsAlias() {
        assertEquals("vless", ShareLink.parse(
            "VLESS://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls")!!.proto)
        val h = ShareLink.parse("HY2://pw@203.0.113.40:8443?sni=example.com")!!
        assertEquals("hysteria2", h.proto)
        assertEquals("hysteria2", out("hy2://pw@203.0.113.40:8443?sni=example.com")!!.getString("type"))
    }

    @Test fun unknownSchemesAreNull() {
        assertNull(ShareLink.parse("http://203.0.113.10:80"))
        assertNull(ShareLink.parse("tuic://a@203.0.113.10:443"))
        assertNull(ShareLink.parse("203.0.113.10:443"))
        assertNull(ShareLink.parse(""))
    }

    @Test fun invalidPortsAreNull() {
        val u = "11111111-1111-4111-8111-111111111111"
        for (p in listOf("0", "65536", "99999", "99999999999999999999")) {
            assertNull("puerto $p", ShareLink.parse("vless://$u@203.0.113.10:$p?security=tls"))
        }
        assertNull(ShareLink.parse("vless://$u@203.0.113.10?security=tls"))
        assertNull(ShareLink.parse("vless://$u@203.0.113.10:?security=tls"))
        assertNull(ShareLink.parse("vless://$u@203.0.113.10:44x?security=tls"))
        assertNotNull(ShareLink.parse("vless://$u@203.0.113.10:65535?security=tls"))
        assertNotNull(ShareLink.parse("vless://$u@203.0.113.10:1?security=tls"))
    }

    @Test fun nonPublicHostsAreRejected() {
        val u = "11111111-1111-4111-8111-111111111111"
        val bad = listOf(
            "10.0.0.1", "192.168.1.1", "172.16.0.5", "127.0.0.1", "100.64.0.1", "169.254.1.1", "0.0.0.0",
            "198.18.0.1", "224.0.0.1", "255.255.255.255", "localhost", "intranet", "router.local",
            "foo.lan", "x.internal", "0x7f.1", "2130706433", "999.1.1.1", "-a.example.com", "a..example.com",
            "[::1]", "[::]", "[fe80::1]", "[fc00::1]", "[fd12::1]", "[ff02::1]", "[::ffff:10.0.0.1]",
            "[::ffff:a00:1]", "[::ffff:127.0.0.1]", "[1:2:3]x",
        )
        for (h in bad) assertNull("host $h", ShareLink.parse("vless://$u@$h:443?security=tls"))
        for (h in listOf("203.0.113.10", "example.com", "a.b.example.org", "[2001:db8::1]", "[::ffff:8.8.8.8]")) {
            assertNotNull("host $h", ShareLink.parse("vless://$u@$h:443?security=tls"))
        }
    }

    @Test fun ipv6HostKeepsNoBrackets() {
        val s = ShareLink.parse(
            "trojan://secret@[2001:db8::1]:443?sni=example.org")!!
        assertEquals("2001:db8::1", s.host)
        assertEquals("2001:db8::1", ConfigBuilder.outbound(s, "t")!!.getString("server"))
    }

    @Test fun sip002PaddingPercentEncodedIsDecoded() {
        // "aes-256-gcm:pw" en base64 lleva "=" de relleno; SIP002 lo manda como %3D
        val s = ShareLink.parse("ss://YWVzLTI1Ni1nY206cHc%3D@203.0.113.30:8388#x")!!
        assertEquals("aes-256-gcm:pw", s.cred)
        val o = ConfigBuilder.outbound(s, "t")!!
        assertEquals("shadowsocks", o.getString("type"))
        assertEquals("aes-256-gcm", o.getString("method"))
        assertEquals("pw", o.getString("password"))
    }

    @Test fun shadowsocksLegacyWholeBase64Form() {
        // base64("aes-256-gcm:pw@203.0.113.30:8388")
        val whole = java.util.Base64.getEncoder().withoutPadding()
            .encodeToString("aes-256-gcm:pw@203.0.113.30:8388".toByteArray())
        val o = out("ss://$whole#x")!!
        assertEquals("203.0.113.30", o.getString("server"))
        assertEquals(8388, o.getInt("server_port"))
    }

    @Test fun vmessBadJsonOrMissingFieldsAreNull() {
        fun b64(s: String) = java.util.Base64.getEncoder().encodeToString(s.toByteArray())
        assertNull(ShareLink.parse("vmess://" + b64("no es json")))
        assertNull(ShareLink.parse("vmess://!!!no-base64!!!"))
        assertNull(ShareLink.parse("vmess://" + b64("""{"add":"203.0.113.20","port":"443"}""")))
        assertNull(ShareLink.parse("vmess://" + b64("""{"id":"x","port":"443"}""")))
        assertNull(ShareLink.parse("vmess://" + b64("""{"add":"203.0.113.20","id":"x","port":"70000"}""")))
        assertNull(ShareLink.parse("vmess://" + b64("""{"add":"10.0.0.1","id":"x","port":443}""")))
        assertNotNull(ShareLink.parse("vmess://" + b64("""{"add":"203.0.113.20","id":"x","port":443}""")))
    }

    @Test fun garbageNeverThrows() {
        val junk = listOf(
            "vless://", "vless://@:", "vless://a@:443", "ss://", "ss://@", "ss://@a:1", "ss://%%%@a.com:1",
            "vmess://", "trojan://a@b:99999999999999999999", "hysteria2://", "vless://[", "vless://a@[::1",
            "vless://a@b.com:443?%zz=%", "ss://${"A".repeat(3000)}", "\u0000\u0001", "vless://\uD800@a.com:1",
        )
        for (j in junk) ShareLink.parse(j)   // no debe lanzar
    }

    // ---- salidas por protocolo ----

    @Test fun eachFixtureProtocolMapsToExpectedType() {
        val types = fixtureLinks().map { ConfigBuilder.outbound(it, "t")!!.getString("type") }
        assertEquals(
            listOf("vless", "vless", "vmess", "shadowsocks", "shadowsocks", "trojan", "hysteria2", "vless"),
            types,
        )
    }

    @Test fun realityOutboundCarriesKeysFlowAndUtls() {
        val o = outFixture("vless://11111111")
        assertEquals("xtls-rprx-vision", o.getString("flow"))
        val tls = o.getJSONObject("tls")
        assertTrue(tls.getBoolean("enabled"))
        assertEquals("www.microsoft.com", tls.getString("server_name"))
        val r = tls.getJSONObject("reality")
        assertTrue(r.getBoolean("enabled"))
        assertEquals(pbk, r.getString("public_key"))
        assertEquals("ab12", r.getString("short_id"))
        assertEquals("chrome", tls.getJSONObject("utls").getString("fingerprint"))
        assertFalse(o.has("transport"))
    }

    @Test fun vlessWsTlsHasTransportAndHostHeader() {
        val o = outFixture("vless://22222222")
        val t = o.getJSONObject("transport")
        assertEquals("ws", t.getString("type"))
        assertEquals("/ws", t.getString("path"))
        assertEquals("cdn.example.com", t.getJSONObject("headers").getString("Host"))
        assertEquals("cdn.example.com", o.getJSONObject("tls").getString("server_name"))
        assertFalse(o.getJSONObject("tls").has("utls"))
    }

    @Test fun vmessFromFixture() {
        val o = outFixture("vmess://")
        assertEquals("203.0.113.20", o.getString("server"))
        assertEquals(443, o.getInt("server_port"))
        assertEquals("33333333-3333-4333-8333-333333333333", o.getString("uuid"))
        assertEquals(0, o.getInt("alter_id"))
        assertEquals("auto", o.getString("security"))
        assertEquals("ws", o.getJSONObject("transport").getString("type"))
        assertEquals("vm.example.com", o.getJSONObject("tls").getString("server_name"))
    }

    @Test fun shadowsocksFromFixture() {
        val legacy = outFixture("ss://YWVz")
        assertEquals("aes-256-gcm", legacy.getString("method"))
        assertEquals("passw0rd", legacy.getString("password"))
        val sip = outFixture("ss://Y2hh")
        assertEquals("chacha20-ietf-poly1305", sip.getString("method"))
        assertEquals("pa/ss+word", sip.getString("password"))
        assertEquals("example.net", sip.getString("server"))
    }

    @Test fun trojanAndHysteria2FromFixture() {
        val t = outFixture("trojan://")
        assertEquals("secret", t.getString("password"))
        assertEquals("example.org", t.getJSONObject("tls").getString("server_name"))
        val h = outFixture("hysteria2://")
        assertEquals("hy2pass", h.getString("password"))
        assertTrue(h.getJSONObject("tls").getBoolean("insecure"))
        assertEquals("example.com", h.getJSONObject("tls").getString("server_name"))
    }

    @Test fun transportsGrpcHttpHttpupgradeAndUnknown() {
        val base = "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls"
        val g = out("$base&type=grpc&serviceName=svc")!!.getJSONObject("transport")
        assertEquals("grpc", g.getString("type")); assertEquals("svc", g.getString("service_name"))
        val h = out("$base&type=h2&path=%2Fp&host=a.example.com,b.example.com")!!.getJSONObject("transport")
        assertEquals("http", h.getString("type"))
        assertEquals(2, h.getJSONArray("host").length())
        val u = out("$base&type=httpupgrade&host=a.example.com")!!.getJSONObject("transport")
        assertEquals("httpupgrade", u.getString("type")); assertEquals("a.example.com", u.getString("host"))
        assertNull(out("$base&type=kcp"))
        assertNull(out("$base&type=tcp&headerType=http"))
    }

    @Test fun unrepresentableLinksAreNull() {
        val u = "11111111-1111-4111-8111-111111111111"
        assertNull(out("vless://$u@203.0.113.10:443?security=tls&encryption=aes-128-gcm"))
        assertNull(out("ss://YWVzLTI1Ni1nY206cHc%3D@203.0.113.30:8388?plugin=evil-plugin%3Bx=1"))
        val badMethod = java.util.Base64.getEncoder().encodeToString("rot13:pw".toByteArray())
        assertNull(out("ss://$badMethod@203.0.113.30:8388"))
        assertNull(out("hysteria2://pw@203.0.113.40:8443?obfs=other"))
        assertNotNull(out("hysteria2://pw@203.0.113.40:8443?obfs=salamander&obfs-password=x"))
    }

    // ---- uTLS, pbk, sid ----

    @Test fun unsafeFingerprintBecomesChromeOnReality() {
        val tls = out(reality("&sid=ab12&fp=unsafe"))!!.getJSONObject("tls")
        assertEquals("chrome", tls.getJSONObject("utls").getString("fingerprint"))
        val none = out(reality("&sid=ab12"))!!.getJSONObject("tls")
        assertEquals("chrome", none.getJSONObject("utls").getString("fingerprint"))
        val ff = out(reality("&sid=ab12&fp=firefox"))!!.getJSONObject("tls")
        assertEquals("firefox", ff.getJSONObject("utls").getString("fingerprint"))
    }

    @Test fun unsafeFingerprintIsOmittedOnPlainTls() {
        val base = "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls"
        assertFalse(out("$base&fp=unsafe")!!.getJSONObject("tls").has("utls"))
        assertFalse(out("$base&fp=")!!.getJSONObject("tls").has("utls"))
        assertEquals("safari", out("$base&fp=safari")!!.getJSONObject("tls")
            .getJSONObject("utls").getString("fingerprint"))
        val hy = out("hysteria2://pw@203.0.113.40:8443?sni=example.com&fp=chrome")!!
        assertFalse(hy.getJSONObject("tls").has("utls"))
    }

    @Test fun invalidPbkIsNull() {
        val u = "11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=reality"
        for (k in listOf(
            "", "short", "A".repeat(42), "A".repeat(44), "!".repeat(43),
            pbk.dropLast(1) + "d",                           // bits sobrantes no canónicos
            pbk.dropLast(1) + "%2B",                         // alfabeto estándar, no url-safe
            pbk.dropLast(1) + "=",
        )) {
            assertNull("pbk '$k'", out("vless://$u&pbk=$k&sid=ab"))
        }
        assertNull("sin pbk", out("vless://$u&sid=ab"))
        assertNotNull(out("vless://$u&pbk=$pbk&sid=ab"))
    }

    @Test fun sidMustBeEvenHexAtMost16() {
        assertNotNull(out(reality("")))                      // vacío permitido
        assertNotNull(out(reality("&sid=0123456789abcdef")))  // 16
        assertNull(out(reality("&sid=0123456789abcdef01")))   // 18
        assertNull(out(reality("&sid=abc")))                  // impar
        assertNull(out(reality("&sid=zz")))                   // no hex
    }

    // ---- config completa ----

    private fun goodFive(): List<ShareLink> {
        val ok = fixtureLinks().filter { ConfigBuilder.outbound(it, "x") != null }
        assertTrue(ok.size >= 5)
        return ok.take(5)
    }

    @Test fun vpnConfigShape() {
        val cfg = JSONObject(ConfigBuilder.vpn(fixtureLinks(), VpnOpts()))
        val route = cfg.getJSONObject("route")
        assertEquals("auto", route.getString("final"))
        assertTrue(route.getBoolean("auto_detect_interface"))
        assertEquals("dns-local", route.getJSONObject("default_domain_resolver").getString("server"))
        assertEquals("prefer_ipv4", cfg.getJSONObject("dns").getString("strategy"))
        assertEquals("dns-remote", cfg.getJSONObject("dns").getString("final"))
        val tun = cfg.getJSONArray("inbounds").getJSONObject(0)
        assertEquals("tun", tun.getString("type"))
        assertTrue(tun.getBoolean("auto_route"))
        assertEquals(2, tun.getJSONArray("address").length())

        val outs = cfg.getJSONArray("outbounds")
        val urltest = (0 until outs.length()).map { outs.getJSONObject(it) }.first { it.getString("type") == "urltest" }
        assertEquals("auto", urltest.getString("tag"))
        assertEquals(8, urltest.getJSONArray("outbounds").length())
    }

    @Test fun vpnTagsAreUniqueAndGroupMembersExist() {
        val cfg = JSONObject(ConfigBuilder.vpn(fixtureLinks(), VpnOpts()))
        val outs = cfg.getJSONArray("outbounds")
        val tags = (0 until outs.length()).map { outs.getJSONObject(it).getString("tag") }
        assertEquals(tags.size, tags.toSet().size)
        assertTrue("auto" in tags && "direct" in tags)
        val members = (0 until outs.length()).map { outs.getJSONObject(it) }
            .first { it.getString("tag") == "auto" }.getJSONArray("outbounds")
        for (i in 0 until members.length()) assertTrue(members.getString(i) in tags)
    }

    @Test fun hostileLinkAmongFiveGoodStillGivesFiveOutbounds() {
        val hostile = ShareLink.parse(reality("&sid=abc"))   // parsea, pero no es representable (sid impar)
        assertNotNull(hostile)
        val bad2 = ShareLink.parse(reality("&sid=ab").replace(pbk, "A".repeat(42)))
        assertNotNull(bad2)
        val servers = goodFive().toMutableList().also { it.add(2, hostile!!); it.add(bad2!!) }
        val cfg = JSONObject(ConfigBuilder.vpn(servers, VpnOpts()))
        val outs = cfg.getJSONArray("outbounds")
        val members = (0 until outs.length()).map { outs.getJSONObject(it) }
            .first { it.getString("tag") == "auto" }.getJSONArray("outbounds")
        assertEquals(5, members.length())
        assertEquals(5 + 2, outs.length())   // 5 + urltest + direct
    }

    @Test fun vpnWithoutUsableServersThrows() {
        val hostile = ShareLink.parse(reality("&sid=abc"))!!
        try { ConfigBuilder.vpn(listOf(hostile), VpnOpts()); org.junit.Assert.fail("debía lanzar") }
        catch (e: IllegalArgumentException) { /* ok */ }
        try { ConfigBuilder.vpn(emptyList(), VpnOpts()); org.junit.Assert.fail("debía lanzar") }
        catch (e: IllegalArgumentException) { /* ok */ }
    }

    @Test fun vpnUsesOnly114Syntax() {
        val text = ConfigBuilder.vpn(fixtureLinks(), VpnOpts())
        for (banned in listOf("\"sniff\":true", "\"sniff_override", "inet4_address", "inet6_address",
            "domain_strategy", "independent_cache", "\"address\":\"tls:", "\"address\":\"https:", "download_detour")) {
            assertFalse("campo retirado $banned", text.contains(banned))
        }
        val cfg = JSONObject(text)
        val dns = cfg.getJSONObject("dns").getJSONArray("servers")
        for (i in 0 until dns.length()) {
            assertTrue(dns.getJSONObject(i).has("type"))
            assertFalse(dns.getJSONObject(i).has("address") && dns.getJSONObject(i).get("address") is String)
        }
        val inbound = cfg.getJSONArray("inbounds").getJSONObject(0)
        assertFalse(inbound.has("sniff"))
        assertTrue(cfg.getJSONObject("route").getJSONArray("rules").toString().contains("\"action\":\"sniff\""))
    }

    @Test fun vpnDnsRuleListsOnlyDomainNamedServers() {
        val cfg = JSONObject(ConfigBuilder.vpn(fixtureLinks(), VpnOpts()))
        val rule = cfg.getJSONObject("dns").getJSONArray("rules").getJSONObject(0)
        assertEquals("dns-local", rule.getString("server"))
        val domains = rule.getJSONArray("domain")
        val set = (0 until domains.length()).map { domains.getString(it) }.toSet()
        assertEquals(setOf("example.com", "example.net", "example.org"), set)
    }

    @Test fun hostileNameNeverReachesConfig() {
        val text = ConfigBuilder.vpn(fixtureLinks(), VpnOpts())
        assertFalse(text.contains("<img"))
        assertFalse(text.contains("onerror"))
        assertFalse(text.contains("Reality-Test"))
    }

    @Test fun probeHasNoTunAndOneMixedPerRepresentableServer() {
        val hostile = ShareLink.parse(reality("&sid=abc"))!!
        val servers = listOf(fixtureLinks()[0], hostile) + fixtureLinks().drop(1)
        val plan = ConfigBuilder.probePlan(servers, 20000)
        val cfg = JSONObject(plan.json)
        assertEquals(plan.json, ConfigBuilder.probe(servers, 20000))
        val inb = cfg.getJSONArray("inbounds")
        assertEquals(8, inb.length())
        for (i in 0 until inb.length()) {
            val o = inb.getJSONObject(i)
            assertEquals("mixed", o.getString("type"))
            assertEquals("127.0.0.1", o.getString("listen"))
            assertEquals(20000 + i, o.getInt("listen_port"))   // sin huecos
        }
        assertEquals(8, cfg.getJSONArray("outbounds").length())
        assertEquals(8, cfg.getJSONObject("route").getJSONArray("rules").length())
        assertTrue(cfg.getJSONObject("route").has("default_domain_resolver"))
        assertFalse(plan.json.contains("\"tun\""))
        assertEquals(servers.size, plan.ports.size)
        assertNull(plan.ports[1])
        assertEquals(20000, plan.ports[0])
        assertEquals(20001, plan.ports[2])
    }

    @Test fun probeTagsMatchRulesAndAreUnique() {
        val cfg = JSONObject(ConfigBuilder.probe(fixtureLinks(), 30000))
        val outs = cfg.getJSONArray("outbounds")
        val tags = (0 until outs.length()).map { outs.getJSONObject(it).getString("tag") }
        assertEquals(tags.size, tags.toSet().size)
        val rules = cfg.getJSONObject("route").getJSONArray("rules")
        for (i in 0 until rules.length()) {
            assertTrue(rules.getJSONObject(i).getString("outbound") in tags)
        }
    }

    // ---- enlaces que sing-box rechazaría al construir la config ----

    private fun b64(n: Int) = java.util.Base64.getEncoder().encodeToString(ByteArray(n) { 0x41 })
    private fun ss2022(method: String, pw: String) = "ss://$method:$pw@203.0.113.31:8388#x"

    private fun assertDroppedAmongGood(hostileLine: String) {
        val hostile = ShareLink.parse(hostileLine)
        assertNotNull("debe parsear: $hostileLine", hostile)
        assertNull(ConfigBuilder.outbound(hostile!!, "t"))
        val servers = goodFive().toMutableList().also { it.add(3, hostile) }
        val cfg = JSONObject(ConfigBuilder.vpn(servers, VpnOpts()))
        val outs = cfg.getJSONArray("outbounds")
        val members = (0 until outs.length()).map { outs.getJSONObject(it) }
            .first { it.getString("tag") == "auto" }.getJSONArray("outbounds")
        assertEquals(5, members.length())
    }

    @Test fun bogusFlowIsDropped() {
        val base = "vless://11111111-1111-4111-8111-111111111111@203.0.113.10:443?security=tls"
        assertDroppedAmongGood("$base&flow=bogus")
        assertEquals("xtls-rprx-vision", out("$base&flow=xtls-rprx-vision")!!.getString("flow"))
        assertFalse(out("$base&flow=")!!.has("flow"))
    }

    @Test fun ss2022NeedsKeyOfExactLength() {
        assertDroppedAmongGood(ss2022("2022-blake3-aes-128-gcm", b64(32)))
        assertDroppedAmongGood(ss2022("2022-blake3-aes-256-gcm", b64(16)))
        assertDroppedAmongGood(ss2022("2022-blake3-chacha20-poly1305", "no-es-base64"))
        assertDroppedAmongGood(ss2022("2022-blake3-aes-128-gcm", b64(16) + ":" + b64(32)))
        assertEquals("shadowsocks", out(ss2022("2022-blake3-aes-128-gcm", b64(16)))!!.getString("type"))
        assertNotNull(out(ss2022("2022-blake3-aes-256-gcm", b64(32))))
        assertNotNull(out(ss2022("2022-blake3-aes-256-gcm", b64(32) + ":" + b64(32))))
    }

    @Test fun salamanderNeedsPassword() {
        assertDroppedAmongGood("hysteria2://pw@203.0.113.40:8443?obfs=salamander")
        assertDroppedAmongGood("hysteria2://pw@203.0.113.40:8443?obfs=salamander&obfs-password=")
    }

    // ---- vpnChecked: red de seguridad con bisección ----

    private val marker = "203.0.113.99"
    private fun marked() = ShareLink.parse("vless://11111111-1111-4111-8111-111111111111@$marker:443?security=tls")!!
    private val fakeCheck: (String) -> String? = { if (it.contains(marker)) "unsupported thing" else null }

    private fun members(json: String): Int {
        val outs = JSONObject(json).getJSONArray("outbounds")
        return (0 until outs.length()).map { outs.getJSONObject(it) }
            .first { it.getString("tag") == "auto" }.getJSONArray("outbounds").length()
    }

    @Test fun vpnCheckedDropsOffendersByBisection() {
        val good = goodFive()
        val servers = listOf(marked()) + good.take(2) + marked() + good.drop(2) + marked()
        var calls = 0
        val json = ConfigBuilder.vpnChecked(servers, { calls++; fakeCheck(it) })
        assertEquals(5, members(json))
        assertFalse(json.contains(marker))
        assertTrue(calls > 1)
    }

    @Test fun vpnCheckedChecksOnceWhenAllGood() {
        var calls = 0
        val json = ConfigBuilder.vpnChecked(goodFive(), { calls++; fakeCheck(it) })
        assertEquals(5, members(json))
        assertEquals(1, calls)
    }

    @Test fun vpnCheckedThrowsWhenNoneSurvive() {
        try { ConfigBuilder.vpnChecked(listOf(marked(), marked()), fakeCheck); org.junit.Assert.fail("debía lanzar") }
        catch (e: IllegalArgumentException) { assertTrue(e.message!!.contains("unsupported thing")) }
        try { ConfigBuilder.vpnChecked(listOf(marked()), { "siempre falla" }); org.junit.Assert.fail() }
        catch (e: IllegalArgumentException) { /* ok */ }
    }

    @Test fun probePortsMustFit() {
        val links = fixtureLinks()
        try { ConfigBuilder.probe(links, 65535); org.junit.Assert.fail("debía lanzar") }
        catch (e: IllegalArgumentException) { /* ok */ }
        try { ConfigBuilder.probe(links, 0); org.junit.Assert.fail("debía lanzar") }
        catch (e: IllegalArgumentException) { /* ok */ }
        assertNotNull(ConfigBuilder.probe(links, 65535 - links.size))
    }

    // Vuelca las configs para que CI las suba como artefacto y se validen con `sing-box check`.
    @Test fun dumpConfigsForSingBoxCheck() {
        val dir = File(System.getProperty("orbita.dump.dir") ?: "build/config-dump")
        dir.mkdirs()
        val links = fixtureLinks()
        val vpn = ConfigBuilder.vpn(links, VpnOpts())
        val probe = ConfigBuilder.probe(links, 20000)
        File(dir, "vpn.json").writeText(vpn)
        File(dir, "probe.json").writeText(probe)
        assertTrue(JSONObject(vpn).has("route"))
        assertTrue(JSONObject(probe).has("route"))
        assertTrue(JSONArray(JSONObject(probe).getJSONArray("inbounds").toString()).length() > 0)
    }
}
