package io.github.mrd0nut.orbita.web

import android.app.Activity
import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import io.github.mrd0nut.orbita.vpn.ConnMeta
import io.github.mrd0nut.orbita.vpn.LastConfig
import io.github.mrd0nut.orbita.vpn.Logs
import io.github.mrd0nut.orbita.vpn.Messages
import io.github.mrd0nut.orbita.vpn.Phase
import io.github.mrd0nut.orbita.vpn.VpnConsent
import io.github.mrd0nut.orbita.vpn.VpnController
import io.github.mrd0nut.orbita.vpn.VpnState
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/**
 * Puente de la interfaz web con la VPN. Es el ÚNICO camino JS -> nativo y va por
 * `addWebMessageListener` (limitado al origen de los assets); no hay `addJavascriptInterface`.
 * Cada mensaje se vuelve a comprobar aquí (origen, marco principal, forma y tamaños) aunque la
 * página ya lo haya filtrado.
 */
class Bridge(
    private val activity: Activity,
    private val consent: VpnConsent,
    private val actions: Actions,
) : WebViewCompat.WebMessageListener {

    /** Lo que el puente no puede hacer solo (necesita la actividad / el sistema). */
    interface Actions {
        fun openExternal(url: String)
        fun saveFile(name: String, mime: String, text: String)
        fun backResult(id: Long, handled: Boolean)
    }

    private companion object {
        const val TAG = "OrbitaBridge"
    }

    private var reply: JavaScriptReplyProxy? = null
    private val worker = Executors.newSingleThreadExecutor { r -> Thread(r, "orbita-bridge").apply { isDaemon = true } }
    private val seq = AtomicLong()
    private val gate = PushGate()
    @Volatile private var tags: Map<String, String> = emptyMap()

    override fun onPostMessage(
        view: WebView,
        message: WebMessageCompat,
        sourceOrigin: Uri,
        isMainFrame: Boolean,
        replyProxy: JavaScriptReplyProxy,
    ) {
        if (!isMainFrame || !BridgeProtocol.isTrustedOrigin(sourceOrigin.scheme, sourceOrigin.host, sourceOrigin.port)) {
            Log.w(TAG, "mensaje de un origen no permitido: ignorado")
            return
        }
        if (message.type != WebMessageCompat.TYPE_STRING) return
        reply = replyProxy
        when (val m = BridgeProtocol.parse(message.data)) {
            null -> Logs.debug(TAG) { "mensaje inválido ignorado" }
            is BridgeMsg.Connect -> connect(m)
            BridgeMsg.Disconnect -> {
                seq.incrementAndGet()                      // anula una preparación de config en curso
                gate.end()
                VpnController.stop(activity)
            }
            BridgeMsg.Status -> push(VpnController.refresh(activity))
            // Gancho del Explorador (4b): se acepta y se valida, pero todavía no hace nada.
            is BridgeMsg.Explore -> Logs.debug(TAG) { "explore: ${m.links.size} enlaces (sin efecto aún)" }
            is BridgeMsg.OpenExternal -> actions.openExternal(m.url)
            is BridgeMsg.Download -> actions.saveFile(m.name, m.mime, m.text)
            is BridgeMsg.BackResult -> actions.backResult(m.id, m.handled)
        }
    }

    private fun connect(m: BridgeMsg.Connect) {
        val mine = seq.incrementAndGet()
        gate.begin()
        VpnController.clearError()
        // Preparar la config valida cada enlace con libbox: lento con 30-60, fuera del hilo principal.
        worker.execute {
            val outcome = try {
                val config = VpnController.configFromLinks(activity, m.links)
                Result.success(config)
            } catch (e: IllegalArgumentException) {
                Result.failure(e)
            } catch (e: Exception) {
                Logs.fail(TAG, "preparar config", e)
                Result.failure(e)
            }
            if (seq.get() != mine) return@execute          // llegó otro «conectar» o «desconectar»
            activity.runOnUiThread {
                if (seq.get() != mine) return@runOnUiThread
                outcome.fold(
                    { config ->
                        tags = BridgeProtocol.tagsOf(config)
                        // true = el aviso de permiso del sistema está abierto: el resultado llegará por onActivityResult.
                        // Empujar el estado ahora (aún «Sin proteger») haría cancelar a la página el intento que acaba de pedir.
                        val waiting = consent.connect(config, ConnMeta(m.cc, m.name.ifBlank { m.cc }))
                        if (!waiting) push(VpnController.state.value)
                    },
                    { e ->
                        VpnController.reportError(
                            if (e is IllegalArgumentException) BridgeProtocol.NO_VALID_SERVERS else Messages.engine(e.message),
                        )
                        // El StateFlow descarta valores iguales: un fallo idéntico al anterior no emitiría nada y la página
                        // se quedaría en «Conectando…». Se empuja siempre el estado actual tras cada intento.
                        push(VpnController.state.value)
                    },
                )
            }
        }
    }

    /** Estado real de la VPN hacia la página (desde el hilo principal). */
    fun push(state: VpnState) {
        val r = reply ?: return
        if (!gate.allow(state)) return
        var t = tags
        if (t.isEmpty() && state.phase != Phase.Idle) {
            // Servicio que sobrevivió a la actividad: las etiquetas salen de la última conexión guardada.
            t = BridgeProtocol.tagsOf(LastConfig.load(activity)?.config)
            tags = t
        }
        try {
            r.postMessage(BridgeProtocol.encodeState(state, t))
        } catch (e: Exception) {
            // La página se recargó o se cerró: el siguiente mensaje suyo trae un canal nuevo.
            reply = null
        }
    }

    /** Mensaje suelto hacia la página (p. ej. {t:'back'}); false si no hay canal. */
    fun postRaw(text: String): Boolean {
        val r = reply ?: return false
        return try {
            r.postMessage(text)
            true
        } catch (e: Exception) {
            reply = null
            false
        }
    }

    /** La página se recargó: el canal anterior ya no vale. */
    fun pageReloaded() {
        reply = null
        gate.end()
    }

    /** Alguien pidió parar (notificación, tile, la propia página): se acaba la espera y la página se entera ya. */
    fun stopRequested() {
        seq.incrementAndGet()
        gate.end()
        push(VpnController.state.value)
    }

    fun close() {
        seq.incrementAndGet()
        worker.shutdownNow()
    }
}
