package io.github.mrd0nut.orbita.web

import io.github.mrd0nut.orbita.web.UrlPolicy.Route
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UrlPolicyTest {
    @Test fun onlyTheAppOriginStaysInside() {
        assertEquals(Route.InApp, UrlPolicy.route("https://appassets.androidplatform.net/www/index.html"))
        assertEquals(Route.InApp, UrlPolicy.route("HTTPS://AppAssets.AndroidPlatform.net/www/js/app/main.js?v=6"))
        assertEquals(Route.External, UrlPolicy.route("http://appassets.androidplatform.net/www/index.html"))
        assertEquals(Route.External, UrlPolicy.route("https://appassets.androidplatform.net.evil.com/www/index.html"))
        assertEquals(Route.External, UrlPolicy.route("https://appassets.androidplatform.net@evil.com/"))
        assertEquals(Route.External, UrlPolicy.route("https://user:pw@appassets.androidplatform.net/www/"))
        assertEquals(Route.External, UrlPolicy.route("https://appassets.androidplatform.net:8443/www/"))
        assertEquals(Route.External, UrlPolicy.route("https://example.com/"))
    }

    @Test fun customSchemesAndIntentsGoOut() {
        assertEquals(Route.External, UrlPolicy.route("hiddify://import/x"))
        assertEquals(Route.External, UrlPolicy.route("openvpn://import-profile/https://x/a.ovpn"))
        assertEquals(Route.External, UrlPolicy.route("market://details?id=app.hiddify.com"))
        assertEquals(Route.External, UrlPolicy.route("mailto:a@b.c"))
        assertEquals(Route.IntentUri, UrlPolicy.route("intent://import/x#Intent;scheme=hiddify;package=app.hiddify.com;end"))
        assertEquals(Route.IntentUri, UrlPolicy.route("INTENT://x#Intent;end"))
    }

    @Test fun dangerousSchemesAreBlocked() {
        for (u in listOf("javascript:alert(1)", "file:///data/data/io.github.mrd0nut.orbita/files/x", "content://x/y", "data:text/html,hi", "blob:https://x/uuid", "about:blank", "android-app://x", "view-source:https://x", "", "   ", "no scheme", "1http://x")) {
            assertEquals(u, Route.Block, UrlPolicy.route(u))
        }
        assertEquals(Route.Block, UrlPolicy.route(null))
    }

    @Test fun opaqueUrisAreNotAppAssets() {
        assertFalse(UrlPolicy.isAppAsset("about:blank"))
        assertFalse(UrlPolicy.isAppAsset("data:text/plain,x"))
        assertFalse(UrlPolicy.isAppAsset("blob:https://appassets.androidplatform.net/x"))
        assertFalse(UrlPolicy.isAppAsset(null))
        assertFalse(UrlPolicy.isAppAsset("https://appassets.androidplatform.net/ bad space"))
        assertTrue(UrlPolicy.isAppAsset("https://appassets.androidplatform.net/www/fuentes.json"))
    }

    @Test fun intentFallbackAndDataGuards() {
        assertTrue(UrlPolicy.fallbackAllowed("https://play.google.com/store/apps/details?id=app.hiddify.com"))
        assertFalse(UrlPolicy.fallbackAllowed("http://x"))
        assertFalse(UrlPolicy.fallbackAllowed("javascript:1"))
        assertFalse(UrlPolicy.fallbackAllowed("https://appassets.androidplatform.net/www/index.html"))
        assertFalse(UrlPolicy.fallbackAllowed(null))
        assertTrue(UrlPolicy.intentDataBlocked("file"))
        assertTrue(UrlPolicy.intentDataBlocked("CONTENT"))
        assertFalse(UrlPolicy.intentDataBlocked("hiddify"))
        assertFalse(UrlPolicy.intentDataBlocked(null))
    }

    @Test fun webViewVersionGate() {
        assertEquals(126, WebViewVersion.major("126.0.6478.122"))
        assertEquals(null, WebViewVersion.major(null))
        assertEquals(null, WebViewVersion.major("beta"))
        assertTrue(WebViewVersion.supported("102.0.5005.99"))
        assertTrue(WebViewVersion.supported("138.0.7204.63"))
        assertFalse(WebViewVersion.supported("101.0.4951.41"))
        assertFalse(WebViewVersion.supported("80.0.3987.162"))
        assertFalse(WebViewVersion.supported(null))
        assertFalse(WebViewVersion.supported(""))
    }
}
