package io.github.mrd0nut.orbita.web

import java.net.URI

/**
 * A dónde va cada URL que intenta abrir la página: dentro de la app solo lo propio; todo lo demás, fuera.
 * Sin clases de Android (se prueba en la JVM).
 */
object UrlPolicy {
    sealed interface Route {
        /** La propia app (assets locales): se carga en el WebView. */
        data object InApp : Route
        /** `intent:` de Android (p. ej. abrir Hiddify): se interpreta con cuidado. */
        data object IntentUri : Route
        /** Cualquier otro enlace: lo abre el sistema (navegador, app registrada). */
        data object External : Route
        /** Nunca se abre: `javascript:`, `file:`, `content:`… */
        data object Block : Route
    }

    private val SCHEME = Regex("^([A-Za-z][A-Za-z0-9+.-]*):")
    private val BLOCKED = setOf("javascript", "file", "content", "data", "blob", "about", "filesystem", "android-app", "view-source")
    // Los mismos que acepta js/app/deliver.js (openLink): web y las apps cliente conocidas.
    private val EXTERNAL_FROM_PAGE = setOf("https", "hiddify", "karing", "v2rayng", "openvpn", "intent")

    fun route(url: String?): Route {
        val u = url?.trim() ?: return Route.Block
        val scheme = SCHEME.find(u)?.groupValues?.get(1)?.lowercase() ?: return Route.Block
        if (scheme == "https" && isAppAsset(u)) return Route.InApp
        if (scheme in BLOCKED) return Route.Block
        if (scheme == "intent") return Route.IntentUri
        return Route.External
    }

    /** https://appassets.androidplatform.net/… exacto: sin usuario, puerto estándar. Las URIs opacas (about:, data:) no cuentan. */
    fun isAppAsset(url: String?): Boolean {
        if (url == null) return false
        return try {
            val u = URI(url)
            u.scheme.equals("https", ignoreCase = true) && u.host.equals(BridgeProtocol.ORIGIN_HOST, ignoreCase = true) &&
                u.userInfo == null && (u.port == -1 || u.port == 443)
        } catch (e: Exception) {
            false
        }
    }

    /** ¿Puede la página pedir por el puente que se abra esta URL fuera? Solo https y las apps cliente; nunca lo propio. */
    fun externalAllowed(url: String): Boolean {
        if (url.length > 4096) return false
        val scheme = SCHEME.find(url)?.groupValues?.get(1)?.lowercase() ?: return false
        if (scheme !in EXTERNAL_FROM_PAGE) return false
        return !(scheme == "https" && isAppAsset(url))
    }

    /** Esquemas de datos que un `intent:` no puede llevar (abrirían archivos privados de la app). */
    fun intentDataBlocked(dataScheme: String?): Boolean = dataScheme != null && dataScheme.lowercase() in BLOCKED

    /** `S.browser_fallback_url` de un intent: solo https y nunca la propia app. */
    fun fallbackAllowed(url: String?): Boolean =
        url != null && url.length <= 4096 && url.startsWith("https://", ignoreCase = true) && !isAppAsset(url)
}

/** «Android System WebView»: Órbita usa módulos ES y workers de módulo (Chromium 102 o más). */
object WebViewVersion {
    const val MIN_MAJOR = 102

    fun major(versionName: String?): Int? =
        versionName?.let { Regex("^(\\d+)\\.").find(it.trim())?.groupValues?.get(1)?.toIntOrNull() }

    fun supported(versionName: String?): Boolean = (major(versionName) ?: 0) >= MIN_MAJOR

    const val UPDATE_MESSAGE =
        "Órbita necesita una versión más reciente de «Android System WebView».\n\nActualízala desde Google Play y vuelve a abrir Órbita."
}
