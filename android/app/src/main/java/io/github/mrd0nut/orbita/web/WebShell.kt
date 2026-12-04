package io.github.mrd0nut.orbita.web

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Message
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import io.github.mrd0nut.orbita.BuildConfig
import io.github.mrd0nut.orbita.vpn.Logs
import io.github.mrd0nut.orbita.vpn.VpnConsent
import io.github.mrd0nut.orbita.vpn.VpnController
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * La interfaz de Órbita (la web del repo, copiada al APK en `assets/www/`) dentro de un WebView:
 * se sirve por https desde `appassets.androidplatform.net`, sin red y sin service worker; solo lo
 * propio se queda dentro, y el único puente hacia el nativo es [Bridge].
 */
class WebShell(private val activity: Activity, consent: VpnConsent) : Bridge.Actions {
    companion object {
        private const val TAG = "OrbitaWeb"
        const val REQUEST_SAVE = 0x0b19
        private const val GOOGLE_WEBVIEW_PKG = "com.google.android.webview"
        private const val BACK_TIMEOUT_MS = 400L
        private const val MAX_RECREATES = 2
        private const val RECREATE_WINDOW_MS = 60_000L
        // Del proceso, no de la actividad: cuenta los reinicios por caída del WebView aunque la actividad se recree.
        private val recreates = ArrayDeque<Long>()
    }

    /** ¿Se puede recrear otra vez? Como mucho [MAX_RECREATES] por minuto. */
    private fun mayRecreate(): Boolean = synchronized(recreates) {
        val now = android.os.SystemClock.elapsedRealtime()
        while (recreates.isNotEmpty() && now - recreates.first() > RECREATE_WINDOW_MS) recreates.removeFirst()
        if (recreates.size >= MAX_RECREATES) false else { recreates.addLast(now); true }
    }

    val root = FrameLayout(activity)
    private var webView: WebView? = null
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val bridgeImpl = Bridge(activity, consent, this)
    private var pendingSave: Triple<String, String, String>? = null

    init {
        WindowCompat.setDecorFitsSystemWindows(activity.window, false)
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsetsCompat.CONSUMED
        }
        applyTheme()
    }

    /** Fondo y color de iconos de la barra de estado según claro/oscuro (como la página). */
    fun applyTheme() {
        val dark = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        root.setBackgroundColor(if (dark) Color.parseColor("#0D0F13") else Color.parseColor("#F3F1EC"))
        val c = WindowInsetsControllerCompat(activity.window, root)
        c.isAppearanceLightStatusBars = !dark
        c.isAppearanceLightNavigationBars = !dark
    }

    // ---- arranque ----

    @SuppressLint("SetJavaScriptEnabled")
    fun start() {
        val version = try {
            WebViewCompat.getCurrentWebViewPackage(activity)?.versionName
        } catch (e: Exception) {
            null
        }
        if (!WebViewVersion.supported(version)) {
            showMessage(WebViewVersion.UPDATE_MESSAGE, true)
            return
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Sin puente seguro no hay VPN desde la interfaz: mismo aviso (actualizar WebView).
            showMessage(WebViewVersion.UPDATE_MESSAGE, true)
            return
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val wv = WebView(activity)
        webView = wv
        wv.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true                       // localStorage + IndexedDB (memoria del motor)
            allowFileAccess = false
            allowContentAccess = false
            @Suppress("DEPRECATION")
            allowFileAccessFromFileURLs = false
            @Suppress("DEPRECATION")
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(true)                // para atrapar window.open / target=_blank
            javaScriptCanOpenWindowsAutomatically = false
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        wv.setBackgroundColor(Color.TRANSPARENT)

        val loader = WebViewAssetLoader.Builder()
            // /www/… -> assets/www/… (el nombre de la ruta incluye «www/»)
            .addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(activity))
            .build()

        wv.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                // webkit 1.18: las URIs opacas (about:blank, data:, blob:) dan NullPointerException en el loader.
                if (!UrlPolicy.isAppAsset(url.toString())) return null
                return try {
                    val r = loader.shouldInterceptRequest(url)
                    // Solo debug (prueba en emulador): qué recursos de la web se sirven y cuáles faltan.
                    Logs.debug(TAG) { "asset ${if (r != null) "ok" else "MISS"} ${url.path}" }
                    r
                } catch (e: Exception) {
                    Logs.fail(TAG, "assets", e)
                    null
                }
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean =
                route(request.url.toString())

            override fun onPageStarted(view: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                bridgeImpl.pageReloaded()
            }

            override fun onPageFinished(view: WebView, url: String?) {
                if (!BuildConfig.DEBUG) return
                Log.i(TAG, "page finished")
                // Solo debug: unos segundos después, qué ha pintado la página (el motor ya habrá contestado).
                view.postDelayed({
                    view.evaluateJavascript("(function(){var s=document.getElementById('status');return document.title+'|'+(s?s.textContent:'sin #status')})()") {
                        Log.i(TAG, "page probe $it")
                    }
                }, 8000)
            }

            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                // El proceso del WebView murió (memoria): se recrea la actividad; el estado real de la VPN se vuelve a leer.
                Logs.fail(TAG, "render process gone")
                activity.runOnUiThread {
                    if (mayRecreate()) activity.recreate()
                    else {
                        webView?.let { root.removeView(it); it.destroy() }
                        webView = null
                        showMessage("El visor web de Android se ha cerrado varias veces seguidas.\n\nCierra Órbita, reinicia el móvil si sigue pasando y vuelve a abrirla.", false)
                    }
                }
                return true
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(m: android.webkit.ConsoleMessage): Boolean {
                // Solo debug: la consola de la página a logcat (la prueba de emulador busca errores JS).
                Logs.debug(TAG) { "console ${m.messageLevel()} ${m.sourceId()?.substringAfterLast('/')}:${m.lineNumber()} ${m.message()}" }
                return true
            }

            override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
                if (!isUserGesture) return false
                // Ventana temporal sin interfaz: solo sirve para leer la URL y mandarla al sistema.
                val tmp = WebView(activity)
                var done = false
                fun finish(url: String?) {
                    if (done) return
                    done = true
                    if (url != null) route(url)
                    tmp.post { tmp.stopLoading(); tmp.destroy() }
                }
                tmp.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        finish(request.url.toString()); return true
                    }
                    // La ventana nace en about:blank: se espera a la URL de verdad.
                    override fun onPageStarted(v: WebView, url: String?, favicon: android.graphics.Bitmap?) {
                        if (url.isNullOrBlank() || url == "about:blank") return
                        finish(url)
                    }
                }
                // Si nunca llega una URL real, la ventana temporal se destruye sola.
                tmp.postDelayed({ if (!done) { done = true; tmp.stopLoading(); tmp.destroy() } }, 5000)
                (resultMsg.obj as WebView.WebViewTransport).webView = tmp
                resultMsg.sendToTarget()
                return true
            }
        }

        WebViewCompat.addWebMessageListener(wv, BridgeProtocol.LISTENER_NAME, setOf(BridgeProtocol.ORIGIN), bridgeImpl)
        root.addView(wv, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))

        // El estado real de la VPN va a la página cada vez que cambia (también si lo cambia el tile).
        scope.launch { VpnController.state.collect { bridgeImpl.push(it) } }
        scope.launch { VpnController.stopRequests.collect { bridgeImpl.stopRequested() } }
        wv.loadUrl(BridgeProtocol.PAGE_URL)
    }

    fun onResume() { webView?.onResume() }
    fun onPause() { webView?.onPause() }

    fun destroy() {
        backHandler.removeCallbacksAndMessages(null)
        backFallback = null
        scope.cancel()
        bridgeImpl.close()
        webView?.let { root.removeView(it); it.destroy() }
        webView = null
    }

    // ---- estado y botón Atrás ----

    /** Vuelve a mandar a la página el estado actual (tras un permiso o un error, aunque sea igual al anterior). */
    fun pushState() { bridgeImpl.push(VpnController.state.value) }

    private var backFallback: (() -> Unit)? = null
    private var backId = 0L
    private val backHandler = android.os.Handler(android.os.Looper.getMainLooper())

    /** Atrás: la página cierra primero lo que tenga abierto (hoja, aviso); si no, [fallback] (comportamiento normal). */
    fun onBack(fallback: () -> Unit) {
        backHandler.removeCallbacksAndMessages(null)
        val id = ++backId                                  // una respuesta tardía de una petición anterior no vale
        if (webView == null || !bridgeImpl.postRaw(BridgeProtocol.backMessage(id))) { backFallback = null; fallback(); return }
        backFallback = fallback
        backHandler.postDelayed({ if (backId == id) backFallback?.let { f -> backFallback = null; f() } }, BACK_TIMEOUT_MS)
    }

    override fun backResult(id: Long, handled: Boolean) {
        activity.runOnUiThread {
            if (id != backId) return@runOnUiThread
            val f = backFallback ?: return@runOnUiThread
            backFallback = null
            backHandler.removeCallbacksAndMessages(null)
            if (!handled) f()
        }
    }

    // ---- navegación ----

    /** true = ya está tratado (no cargar en el WebView). */
    private fun route(url: String): Boolean {
        when (UrlPolicy.route(url)) {
            UrlPolicy.Route.InApp -> return false
            UrlPolicy.Route.Block -> Logs.debug(TAG) { "bloqueado: esquema no permitido" }
            UrlPolicy.Route.IntentUri -> launchIntentUri(url)
            UrlPolicy.Route.External -> view(url)
        }
        return true
    }

    override fun openExternal(url: String) {
        activity.runOnUiThread {
            when (UrlPolicy.route(url)) {
                UrlPolicy.Route.IntentUri -> launchIntentUri(url)
                UrlPolicy.Route.External -> view(url)
                else -> Unit
            }
        }
    }

    private fun view(url: String) {
        try {
            val i = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
            activity.startActivity(i)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(activity, "No hay ninguna app que abra este enlace.", Toast.LENGTH_LONG).show()
        } catch (e: Exception) {
            Logs.fail(TAG, "abrir enlace", e)
        }
    }

    /** `intent:` de la página: sin componente ni selector explícitos, sin permisos de URI, solo navegable. */
    private fun launchIntentUri(url: String) {
        val i = try {
            Intent.parseUri(url, Intent.URI_INTENT_SCHEME)
        } catch (e: Exception) {
            return
        }
        i.component = null
        i.selector = null
        i.flags = 0
        i.addCategory(Intent.CATEGORY_BROWSABLE)
        if (UrlPolicy.intentDataBlocked(i.data?.scheme)) return
        try {
            activity.startActivity(i)
        } catch (e: ActivityNotFoundException) {
            val fallback = i.getStringExtra("browser_fallback_url")
            if (UrlPolicy.fallbackAllowed(fallback)) view(fallback!!)
            else Toast.makeText(activity, "No hay ninguna app que abra este enlace.", Toast.LENGTH_LONG).show()
        } catch (e: SecurityException) {
            Logs.fail(TAG, "intent", e)
        }
    }

    // ---- descargas (Storage Access Framework) ----

    override fun saveFile(name: String, mime: String, text: String) {
        activity.runOnUiThread {
            pendingSave = Triple(name, mime, text)
            try {
                val i = Intent(Intent.ACTION_CREATE_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime)
                    .putExtra(Intent.EXTRA_TITLE, name)
                @Suppress("DEPRECATION")
                activity.startActivityForResult(i, REQUEST_SAVE)
            } catch (e: Exception) {
                pendingSave = null
                Toast.makeText(activity, "No se pudo abrir el selector de archivos.", Toast.LENGTH_LONG).show()
            }
        }
    }

    /** Desde `onActivityResult`: true si era el guardado. */
    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        if (requestCode != REQUEST_SAVE) return false
        val file = pendingSave
        pendingSave = null
        val uri = data?.data
        if (resultCode == Activity.RESULT_OK && file != null && uri != null) {
            Thread {
                val ok = try {
                    activity.contentResolver.openOutputStream(uri, "wt")?.use { it.write(file.third.toByteArray(Charsets.UTF_8)) } != null
                } catch (e: Exception) {
                    Logs.fail(TAG, "guardar archivo", e)
                    false
                }
                activity.runOnUiThread {
                    Toast.makeText(activity, if (ok) "Guardado: ${file.first}" else "No se pudo guardar el archivo.", Toast.LENGTH_LONG).show()
                }
            }.start()
        }
        return true
    }

    // ---- WebView demasiado viejo ----

    private fun showMessage(message: String, playButton: Boolean) {
        val col = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(64, 64, 64, 64)
        }
        val dark = (activity.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        col.addView(TextView(activity).apply {
            text = message
            textSize = 17f
            gravity = Gravity.CENTER
            setTextColor(if (dark) Color.WHITE else Color.BLACK)
        })
        if (playButton) col.addView(Button(activity).apply {
            text = "Abrir Google Play"
            setOnClickListener {
                try {
                    activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$GOOGLE_WEBVIEW_PKG")))
                } catch (e: Exception) {
                    view("https://play.google.com/store/apps/details?id=$GOOGLE_WEBVIEW_PKG")
                }
            }
        })
        root.addView(col, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
    }
}
