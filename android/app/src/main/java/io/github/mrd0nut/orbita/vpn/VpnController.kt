package io.github.mrd0nut.orbita.vpn

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.VpnService
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.service.quicksettings.TileService
import android.util.AtomicFile
import android.util.Log
import androidx.core.content.ContextCompat
import io.github.mrd0nut.orbita.BuildConfig
import io.github.mrd0nut.orbita.core.ConfigBuilder
import io.github.mrd0nut.orbita.core.ShareLink
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.SetupOptions
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.io.File

/**
 * Punto único de la VPN para la interfaz (Task 4), el tile y la notificación.
 *
 * El estado vive en este proceso, igual que el servicio: si Android mata el proceso, la VPN muere
 * con él y al volver todo arranca en «Sin proteger», que es la verdad. Si el proceso sigue vivo,
 * la actividad recreada lee aquí el estado del servicio en marcha ([refresh] lo contrasta).
 */
object VpnController {
    private const val TAG = "OrbitaVpn"

    private val lock = Any()
    private var machine = Machine()
    private var connectingSince = 0L
    private val _state = MutableStateFlow(VpnState())
    val state: StateFlow<VpnState> = _state.asStateFlow()

    private val _stopRequests = MutableSharedFlow<Unit>(extraBufferCapacity = 1)
    /** Cada vez que alguien (página, notificación, tile) pide parar: la interfaz lo usa para no quedarse en «Conectando…». */
    val stopRequests: SharedFlow<Unit> = _stopRequests.asSharedFlow()

    /** País de la conexión en curso o la última pedida (para notificación y tile). */
    @Volatile var meta: ConnMeta? = null
        private set

    @Volatile private var appContext: Context? = null
    private val main by lazy { Handler(Looper.getMainLooper()) }

    // ---- API ----

    /**
     * Conecta (o cambia en caliente de país si ya está conectada) con [configJson], que debe venir de
     * [configFromLinks] / `ConfigBuilder.vpnChecked`. Guarda la conexión para el tile y la VPN siempre activa.
     * Requiere el permiso de VPN ya concedido (`VpnService.prepare(ctx) == null`); si falta, el estado
     * pasa a «Sin proteger» con el error y devuelve false.
     */
    fun start(ctx: Context, configJson: String, meta: ConnMeta): Boolean {
        val app = remember(ctx)
        try {
            LastConfig.save(app, SavedConn(configJson, meta))
        } catch (e: Exception) {
            Logs.fail(TAG, "guardar conexión", e)
            dispatch(VpnEvent.Rejected(Messages.engine(e.message)))
            return false
        }
        return launch(app, meta)
    }

    /** Reconecta con la última conexión guardada (tile, «Conectar» sin cambios). */
    fun startLast(ctx: Context): Boolean {
        val app = remember(ctx)
        val saved = LastConfig.load(app)
        if (saved == null) {
            dispatch(VpnEvent.Rejected(Messages.NO_CONFIG))
            return false
        }
        return launch(app, saved.meta)
    }

    fun stop(ctx: Context) {
        remember(ctx)
        dispatch(VpnEvent.StopRequested)
        _stopRequests.tryEmit(Unit)
        OrbitaVpnService.current?.requestStop()
    }

    /** La interfaz empieza un intento nuevo: se olvida el error anterior. */
    fun clearError() {
        dispatch(VpnEvent.ClearError)
    }

    /** El usuario pulsó «Cancelar» en el aviso de permiso de VPN del sistema. */
    fun consentDenied() {
        dispatch(VpnEvent.PermissionDenied)
    }

    /** No se pudo ni preparar la conexión (p. ej. ningún servidor válido): se informa sin tocar el túnel. */
    fun reportError(message: String) {
        dispatch(VpnEvent.Rejected(message))
    }

    /**
     * Contrasta el estado con el servicio real: llamarlo al crear/volver a la actividad y al mostrarse
     * el tile. Devuelve el estado resultante.
     */
    fun refresh(ctx: Context): VpnState {
        remember(ctx)
        val alive = OrbitaVpnService.current != null
        synchronized(lock) {
            val since = if (machine.state.phase == Phase.Connecting) SystemClock.elapsedRealtime() - connectingSince else 0L
            val next = VpnStates.reconcile(machine, alive, since)
            if (next !== machine) apply(machine, next, "reconcile")
        }
        afterChange()
        return state.value
    }

    /** Prueba de latencia inmediata del grupo «auto» (o de una salida) mientras está conectada. */
    fun urlTest(tag: String = GroupsView.AUTO) {
        OrbitaVpnService.current?.urlTest(tag)
    }

    /**
     * Enlaces de compartición → config de sing-box validada por libbox: descarta uno a uno los que
     * rompen la config (bisección de `vpnChecked`). Lanza IllegalArgumentException si no queda ninguno.
     * Lento con muchos enlaces: llamar fuera del hilo principal.
     */
    fun configFromLinks(ctx: Context, links: List<String>): String {
        Engine.ensure(ctx)
        val servers = links.mapNotNull { ShareLink.parse(it.trim()) }
        return ConfigBuilder.vpnChecked(servers, { json ->
            try {
                Libbox.checkConfig(json)
                null
            } catch (e: Exception) {
                e.message ?: "config inválida"
            }
        })
    }

    // ---- para el servicio ----

    internal fun isCurrent(seq: Long): Boolean = synchronized(lock) { machine.seq == seq }

    /** Arranque iniciado por Android (VPN siempre activa): última conexión guardada o `null`. */
    internal fun startFromSystem(ctx: Context): Long? {
        val app = remember(ctx)
        val saved = LastConfig.load(app) ?: return null
        if (VpnService.prepare(app) != null) return null
        meta = saved.meta
        val seq = dispatch(VpnEvent.StartRequested(saved.meta)).seq
        scheduleTimeout(seq)
        return seq
    }

    internal fun dispatch(event: VpnEvent): Machine {
        val result: Machine
        synchronized(lock) {
            val before = machine
            result = VpnStates.reduce(before, event)
            if (result !== before) apply(before, result, event.javaClass.simpleName)
        }
        afterChange()
        return result
    }

    // ---- interno ----

    private fun launch(app: Context, meta: ConnMeta): Boolean {
        this.meta = meta
        val seq = dispatch(VpnEvent.StartRequested(meta)).seq
        if (VpnService.prepare(app) != null) {
            dispatch(VpnEvent.PermissionMissing(seq))
            return false
        }
        try {
            ContextCompat.startForegroundService(
                app,
                Intent(app, OrbitaVpnService::class.java)
                    .setAction(OrbitaVpnService.ACTION_START)
                    .putExtra(OrbitaVpnService.EXTRA_SEQ, seq),
            )
        } catch (e: Exception) {
            // Android 12+ puede negarse a arrancar un servicio en primer plano desde segundo plano.
            Logs.fail(TAG, "startForegroundService", e)
            dispatch(VpnEvent.EngineFailed(seq, "Android no dejó arrancar el servicio de VPN (${e.javaClass.simpleName})"))
            return false
        }
        scheduleTimeout(seq)
        return true
    }

    private fun scheduleTimeout(seq: Long) {
        main.postDelayed({
            val m = dispatch(VpnEvent.Timeout(seq))
            if (m.state.phase == Phase.Error && m.state.error == Messages.TIMEOUT) {
                OrbitaVpnService.current?.requestStop()
            }
        }, VpnStates.CONNECT_TIMEOUT_MS)
    }

    private fun remember(ctx: Context): Context {
        val app = ctx.applicationContext ?: ctx
        appContext = app
        return app
    }

    /** Bajo [lock]. */
    private fun apply(before: Machine, after: Machine, why: String) {
        machine = after
        if (after.state.phase == Phase.Connecting && before.state.phase != Phase.Connecting) {
            connectingSince = SystemClock.elapsedRealtime()
        }
        _state.value = after.state
        val a = after.state
        val b = before.state
        if (a.phase != b.phase || a.error != b.error || a.activeTag != b.activeTag || a.cc != b.cc) {
            // Línea estable para `adb logcat -s OrbitaVpn` (Task 5): sin direcciones ni credenciales.
            // El texto del error puede llevar detalle de libbox (hosts): en release solo si lo hay.
            val err = if (BuildConfig.DEBUG) a.error else a.error?.let { "sí" }
            Log.i(TAG, "state phase=${a.phase} cc=${a.cc} active=${a.activeTag} ms=${NotificationText.activeDelay(a)} " +
                "servers=${a.delays.size} seq=${after.seq} by=$why error=$err")
        }
    }

    private var lastTilePhase: Phase? = null

    /** El tile se pinta al escuchar; si cambia la fase, se le pide a Android que lo refresque. */
    private fun afterChange() {
        val phase = state.value.phase
        val ctx = appContext ?: return
        val changed = synchronized(lock) {
            val c = phase != lastTilePhase
            lastTilePhase = phase
            c
        }
        if (changed) {
            runCatching { TileService.requestListeningState(ctx, ComponentName(ctx, OrbitaTile::class.java)) }
        }
    }
}

/** Libbox.setup() una sola vez por proceso, antes de cualquier CommandServer o checkConfig. */
object Engine {
    @Volatile private var ready = false

    fun ensure(context: Context) {
        if (ready) return
        synchronized(this) {
            if (ready) return
            val ctx = context.applicationContext ?: context
            val options = SetupOptions()
            options.basePath = ctx.filesDir.path
            options.workingPath = (ctx.getExternalFilesDir(null) ?: ctx.filesDir).path
            options.tempPath = ctx.cacheDir.path
            options.logMaxLines = 3000
            options.crashReportSource = "Application"
            Libbox.setup(options)
            ready = true
            Log.i("Orbita", "libbox ${Libbox.version()}")
        }
    }
}

/** La última conexión, en almacenamiento privado sin copia de seguridad (lleva credenciales de los servidores). */
internal object LastConfig {
    private const val FILE = "last-connection.json"

    private fun file(ctx: Context) = AtomicFile(File(ctx.noBackupFilesDir, FILE))

    @Synchronized
    fun save(ctx: Context, saved: SavedConn) {
        val f = file(ctx)
        val out = f.startWrite()
        try {
            out.write(saved.encode().toByteArray(Charsets.UTF_8))
            f.finishWrite(out)
        } catch (e: Exception) {
            f.failWrite(out)
            throw e
        }
    }

    @Synchronized
    fun load(ctx: Context): SavedConn? = try {
        SavedConn.decode(String(file(ctx).readFully(), Charsets.UTF_8))
    } catch (e: Exception) {
        null
    }

    fun exists(ctx: Context): Boolean = File(ctx.noBackupFilesDir, FILE).exists()
}
