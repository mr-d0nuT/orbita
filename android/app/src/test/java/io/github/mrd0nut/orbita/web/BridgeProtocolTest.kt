package io.github.mrd0nut.orbita.web

import io.github.mrd0nut.orbita.core.ConfigBuilder
import io.github.mrd0nut.orbita.core.ShareLink
import io.github.mrd0nut.orbita.vpn.Phase
import io.github.mrd0nut.orbita.vpn.VpnState
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeProtocolTest {
    private val good = "vless://11111111-1111-4111-8111-111111111111@h1.example:443?security=tls&type=tcp#n"

    private fun connect(links: List<Any?>, cc: Any? = "DE", name: Any? = "Alemania"): String =
        JSONObject().put("t", "connect").put("cc", cc).put("name", name).put("links", JSONArray(links)).toString()

    // ---- origen ----

    @Test fun onlyTheExactHttpsAssetOriginIsTrusted() {
        assertTrue(BridgeProtocol.isTrustedOrigin("https", "appassets.androidplatform.net", -1))
        assertTrue(BridgeProtocol.isTrustedOrigin("https", "appassets.androidplatform.net", 443))
        assertFalse(BridgeProtocol.isTrustedOrigin("http", "appassets.androidplatform.net", -1))
        assertFalse(BridgeProtocol.isTrustedOrigin("https", "appassets.androidplatform.net", 8443))
        assertFalse(BridgeProtocol.isTrustedOrigin("https", "evil.appassets.androidplatform.net", -1))
        assertFalse(BridgeProtocol.isTrustedOrigin("https", "appassets.androidplatform.net.evil.com", -1))
        assertFalse(BridgeProtocol.isTrustedOrigin("https", "example.com", -1))
        assertFalse(BridgeProtocol.isTrustedOrigin(null, null, -1))
    }

    // ---- mensajes válidos ----

    @Test fun simpleMessages() {
        assertEquals(BridgeMsg.Disconnect, BridgeProtocol.parse("""{"t":"disconnect"}"""))
        assertEquals(BridgeMsg.Status, BridgeProtocol.parse("""{"t":"status"}"""))
    }

    @Test fun connectKeepsValidLinksAndCleansTheName() {
        val m = BridgeProtocol.parse(connect(listOf(good, good + "2"), name = "  Ale\u0007mania  ")) as BridgeMsg.Connect
        assertEquals("DE", m.cc)
        assertEquals("Alemania", m.name)
        assertEquals(2, m.links.size)
        val long = BridgeProtocol.parse(connect(listOf(good), name = "x".repeat(100))) as BridgeMsg.Connect
        assertEquals(40, long.name.length)
    }

    @Test fun connectDropsHostileLinksOneByOne() {
        val m = BridgeProtocol.parse(connect(listOf(good, "x".repeat(5000), 42, "", "a\nb", JSONObject.NULL, good + "3"))) as BridgeMsg.Connect
        assertEquals(listOf(good, good + "3"), m.links)
    }

    // ---- mensajes inválidos ----

    @Test fun connectRejectsBadCountryAndBadLists() {
        assertNull(BridgeProtocol.parse(connect(listOf(good), cc = "de")))
        assertNull(BridgeProtocol.parse(connect(listOf(good), cc = "DEU")))
        assertNull(BridgeProtocol.parse(connect(listOf(good), cc = 5)))
        assertNull(BridgeProtocol.parse(connect(emptyList())))
        assertNull("ningún enlace utilizable", BridgeProtocol.parse(connect(listOf("x".repeat(5000), 7))))
        assertNull("más de 60", BridgeProtocol.parse(connect(List(61) { good + it })))
        assertNotNull(BridgeProtocol.parse(connect(List(60) { good + it })))
        assertNull(BridgeProtocol.parse("""{"t":"connect","cc":"DE","links":"nope"}"""))
    }

    @Test fun garbageAndOversizedMessagesAreIgnored() {
        assertNull(BridgeProtocol.parse(null))
        assertNull(BridgeProtocol.parse(""))
        assertNull(BridgeProtocol.parse("not json"))
        assertNull(BridgeProtocol.parse("[1,2]"))
        assertNull(BridgeProtocol.parse("""{"t":"hack"}"""))
        assertNull(BridgeProtocol.parse("""{"t":5}"""))
        assertNull(BridgeProtocol.parse(connect(listOf(good)) + " ".repeat(BridgeProtocol.MAX_MESSAGE_CHARS)))
    }

    @Test fun exploreHook() {
        val m = BridgeProtocol.parse("""{"t":"explore","cc":"FR","links":["$good"]}""") as BridgeMsg.Explore
        assertEquals("FR", m.cc)
        assertEquals(1, m.links.size)
        assertNull((BridgeProtocol.parse("""{"t":"explore","links":["$good"]}""") as BridgeMsg.Explore).cc)
        assertNull(BridgeProtocol.parse("""{"t":"explore","cc":"fr","links":["$good"]}"""))
    }

    @Test fun openExternalOnlyAllowsWebAndClientApps() {
        assertEquals(BridgeMsg.OpenExternal("hiddify://"), BridgeProtocol.parse("""{"t":"openExternal","url":"hiddify://"}"""))
        assertEquals(BridgeMsg.OpenExternal("https://play.google.com/store"), BridgeProtocol.parse("""{"t":"openExternal","url":"https://play.google.com/store"}"""))
        for (bad in listOf("javascript:alert(1)", "file:///data/data/x", "content://x", "http://insecure.example", "market://details?id=x", "https://appassets.androidplatform.net/www/index.html")) {
            assertNull(bad, BridgeProtocol.parse(JSONObject().put("t", "openExternal").put("url", bad).toString()))
        }
        assertNull(BridgeProtocol.parse("""{"t":"openExternal"}"""))
    }

    @Test fun downloadValidatesNameMimeAndSize() {
        fun dl(name: String, mime: String, text: String) = JSONObject().put("t", "download").put("name", name).put("mime", mime).put("text", text).toString()
        val ok = BridgeProtocol.parse(dl("orbita-dns-x.mobileconfig", "application/x-apple-aspen-config", "<plist/>")) as BridgeMsg.Download
        assertEquals("orbita-dns-x.mobileconfig", ok.name)
        assertNull(BridgeProtocol.parse(dl("../etc/passwd", "text/plain", "x")))
        assertNull(BridgeProtocol.parse(dl("a/b.txt", "text/plain", "x")))
        assertNull(BridgeProtocol.parse(dl("..a", "text/plain", "x")))
        assertNull(BridgeProtocol.parse(dl("", "text/plain", "x")))
        assertNull(BridgeProtocol.parse(dl("a.txt", "text", "x")))
        assertNull(BridgeProtocol.parse(dl("a.txt", "text/plain\nX: y", "x")))
        assertNull(BridgeProtocol.parse(dl("a.txt", "text/plain", "x".repeat(BridgeProtocol.MAX_DOWNLOAD_CHARS + 1))))
        assertNotNull(BridgeProtocol.parse(dl("a.txt", "text/plain", "x".repeat(BridgeProtocol.MAX_DOWNLOAD_CHARS))))
    }

    // ---- estado hacia la interfaz ----

    @Test fun stateEncodesPhasesAndOnlyUsefulTags() {
        val st = VpnState(Phase.Connected, cc = "DE", activeTag = "s-1", delays = mapOf("s-0" to 120, "s-1" to 80), upBytes = 5, downBytes = 9)
        val o = JSONObject(BridgeProtocol.encodeState(st, mapOf("s-0" to "a.example:443", "s-1" to "b.example:8443", "s-2" to "c.example:443")))
        assertEquals("state", o.getString("t"))
        assertEquals("connected", o.getString("phase"))
        assertEquals("DE", o.getString("cc"))
        assertEquals("s-1", o.getString("activeTag"))
        assertEquals(80, o.getJSONObject("delays").getInt("s-1"))
        assertEquals("b.example:8443", o.getJSONObject("tags").getString("s-1"))
        assertFalse(o.getJSONObject("tags").has("s-2"))
        assertEquals(9, o.getLong("down"))
        assertTrue(o.isNull("error"))
        val err = JSONObject(BridgeProtocol.encodeState(VpnState(Phase.Error, error = "Cancelaste el permiso"), emptyMap()))
        assertEquals("error", err.getString("phase"))
        assertEquals("Cancelaste el permiso", err.getString("error"))
        assertTrue(err.isNull("cc"))
        assertEquals("idle", JSONObject(BridgeProtocol.encodeState(VpnState(), emptyMap())).getString("phase"))
        assertEquals("connecting", BridgeProtocol.phaseName(Phase.Connecting))
    }

    @Test fun tagsMapEachOutboundToHostPortAsBuiltByConfigBuilder() {
        val links = listOf(
            "vless://11111111-1111-4111-8111-111111111111@one.example:443?security=tls&type=tcp#a",
            "vless://11111111-1111-4111-8111-111111111111@two.example:8443?security=tls&type=tcp#b",
        ).mapNotNull { ShareLink.parse(it) }
        val tags = BridgeProtocol.tagsOf(ConfigBuilder.vpn(links))
        assertEquals("one.example:443", tags["s-0"])
        assertEquals("two.example:8443", tags["s-1"])
        assertFalse(tags.containsKey("auto"))
        assertTrue(BridgeProtocol.tagsOf("no json").isEmpty())
        assertTrue(BridgeProtocol.tagsOf(null).isEmpty())
    }

    @Test fun deeplyNestedJsonDoesNotCrash() {
        assertNull(BridgeProtocol.parse("[".repeat(300_000)))
        assertNull(BridgeProtocol.parse("""{"t":"connect","links":""" + "[".repeat(300_000)))
    }

    @Test fun backResultAndBackMessage() {
        assertEquals(BridgeMsg.BackResult(3, true), BridgeProtocol.parse("""{"t":"backResult","id":3,"handled":true}"""))
        assertEquals(BridgeMsg.BackResult(-1, false), BridgeProtocol.parse("""{"t":"backResult"}"""))
        assertEquals(5, JSONObject(BridgeProtocol.backMessage(5)).getInt("id"))
        assertEquals("back", JSONObject(BridgeProtocol.backMessage(5)).getString("t"))
    }

    @Test fun identicalErrorStatesEncodeIdentically() {
        // El puente empuja el estado tras cada intento aunque no cambie: el texto es el mismo y la página lo trata igual.
        val e = VpnState(Phase.Idle, error = "Has cancelado el permiso de VPN.")
        assertEquals(BridgeProtocol.encodeState(e, emptyMap()), BridgeProtocol.encodeState(e.copy(), emptyMap()))
    }

    @Test fun denyThenConnectAgainThenDenyReachesThePageTwiceWithoutCancellingTheSecondAttempt() {
        var now = 1_000L
        val gate = PushGate { now }
        val denied = VpnState(Phase.Idle, error = "Has cancelado el permiso de VPN.")
        val pushed = ArrayList<VpnState>()
        fun emit(s: VpnState) { if (gate.allow(s)) pushed.add(s) }

        // Primer intento: se pide, el usuario cancela.
        gate.begin(); emit(VpnState()); emit(denied)
        // Segundo intento: la interfaz lo pide; se borra el error viejo y el aviso del sistema sigue abierto.
        now += 5_000
        gate.begin()
        emit(VpnState())                       // ClearError: NO debe llegar a la página
        assertEquals(listOf(denied), pushed)   // solo el primer fallo, nada del «limpiado»
        emit(denied)                           // segunda cancelación: ahora sí llega
        assertEquals(listOf(denied, denied), pushed)
    }

    @Test fun gateLetsRealResultsThroughAndExpires() {
        var now = 10L
        val gate = PushGate { now }
        gate.begin()
        assertFalse(gate.allow(VpnState()))
        assertTrue(gate.allow(VpnState(Phase.Connecting, cc = "DE")))
        assertTrue(gate.allow(VpnState()))             // ya hubo resultado: pasa todo
        gate.begin()
        assertFalse(gate.allow(VpnState()))
        now += PushGate.MAX_WAIT_MS + 1
        assertTrue(gate.allow(VpnState()))             // caducó: no se queda mudo para siempre
        gate.begin(); gate.end()
        assertTrue(gate.allow(VpnState()))
    }

    @Test fun errorWithoutMessageIsNotAResultAndEndsAfterARealOne() {
        var now = 1L
        val gate = PushGate { now }
        gate.begin()
        assertFalse(gate.allow(VpnState(Phase.Error)))              // restos de borrar un error de fase Error
        assertFalse(gate.allow(VpnState(Phase.Idle)))
        assertTrue(gate.allow(VpnState(Phase.Error, error = "No se pudo arrancar la conexión.")))
        assertTrue(gate.allow(VpnState()))                           // cerrada la espera, pasa todo
        gate.begin()
        gate.end()                                                    // parada pedida desde fuera / página recargada
        assertTrue(gate.allow(VpnState()))
    }
}
