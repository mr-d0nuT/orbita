/*
 * Órbita — adapted from sing-box-for-android (SFA), bg/VPNService.kt and bg/BoxService.kt.
 * Copyright (C) nekohasekai and SagerNet contributors.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <http://www.gnu.org/licenses/>.
 */

package io.github.mrd0nut.orbita.vpn

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager.NameNotFoundException
import android.net.IpPrefix
import android.net.ProxyInfo
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import android.util.Log
import androidx.core.content.ContextCompat
import io.github.mrd0nut.orbita.MainActivity
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.RoutePrefixIterator
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import java.net.InetAddress
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger

/**
 * La VPN: VpnService + CommandServer de libbox + PlatformInterface (port mínimo de SFA).
 *
 * Todas las operaciones que tocan la caja (arrancar, recargar, parar) van en orden por un único hilo;
 * el estado visible lo lleva [VpnController] y cada operación comprueba con su `seq` que sigue vigente
 * (si el usuario paró o volvió a conectar entretanto, la operación vieja no resucita nada).
 */
class OrbitaVpnService : VpnService(), OrbitaPlatform, CommandServerHandler {
    companion object {
        private const val TAG = "OrbitaVpn"
        const val ACTION_START = "io.github.mrd0nut.orbita.vpn.START"
        const val EXTRA_SEQ = "io.github.mrd0nut.orbita.vpn.SEQ"

        /** La instancia viva (mismo proceso). `null` = no hay servicio: la VPN no está en marcha. */
        @Volatile
        internal var current: OrbitaVpnService? = null
            private set
    }

    private lateinit var notifier: Notifier
    private val ops: ExecutorService = Executors.newSingleThreadExecutor { Thread(it, "orbita-vpn") }
    /** Operaciones encoladas y aún sin terminar. */
    private val pending = AtomicInteger(0)
    private val mainHandler = Handler(Looper.getMainLooper())
    @Volatile private var destroyed = false
    private val uiScope = MainScope()

    // Solo en el hilo de operaciones:
    private var commandServer: CommandServer? = null
    @Volatile private var status: StatusClient? = null
    /** `seq` del arranque cuya caja está en marcha; -1 = ninguna. */
    @Volatile private var boxSeq = -1L
    @Volatile private var meta: ConnMeta? = null

    /** El túnel abierto por openTun: se cierra al parar para que desaparezca la llave del sistema. */
    @Volatile private var fileDescriptor: ParcelFileDescriptor? = null

    private var receiverRegistered = false
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action == Notifier.ACTION_CLOSE) VpnController.stop(context)
        }
    }

    override fun platformContext(): Context = this

    // ---- ciclo de vida ----

    override fun onCreate() {
        super.onCreate()
        notifier = Notifier(this)
        current = this
        uiScope.launch {
            // La notificación sigue al estado (latencia del URLTest incluida).
            VpnController.state.collect { notifier.update(it, meta) }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val seq: Long
        if (intent?.action == ACTION_START && intent.hasExtra(EXTRA_SEQ)) {
            seq = intent.getLongExtra(EXTRA_SEQ, -1)
        } else {
            // Arranque del sistema (VPN siempre activa) o reinicio sin intent: última conexión guardada.
            val s = VpnController.startFromSystem(this)
            if (s == null) {
                promote() // startForegroundService exige pasar a primer plano aunque sea para irse.
                enqueue { }
                return START_NOT_STICKY
            }
            seq = s
        }
        meta = VpnController.meta
        if (!promote()) {
            VpnController.dispatch(
                if (prepare(this) != null) VpnEvent.PermissionMissing(seq)
                else VpnEvent.EngineFailed(seq, "Android no dejó poner la VPN en primer plano"),
            )
            enqueue { }
            return START_NOT_STICKY
        }
        if (!receiverRegistered) {
            ContextCompat.registerReceiver(
                this, receiver, IntentFilter(Notifier.ACTION_CLOSE), ContextCompat.RECEIVER_NOT_EXPORTED,
            )
            receiverRegistered = true
        }
        enqueue { doStart(seq) }
        return START_NOT_STICKY
    }

    private fun promote(): Boolean = try {
        notifier.startForeground(VpnController.state.value, meta)
        true
    } catch (e: Exception) {
        // Android 14+: systemExempted sin el permiso de VPN concedido → ForegroundServiceTypeNotAllowedException.
        Logs.fail(TAG, "startForeground", e)
        false
    }

    override fun onRevoke() {
        // Otra VPN tomó el control o el usuario retiró el permiso: estado ya, desmontaje en orden.
        Log.i(TAG, "onRevoke")
        VpnController.dispatch(VpnEvent.Revoked)
        enqueue { teardown() }
    }

    override fun onDestroy() {
        val seqAtDeath = boxSeq
        destroyed = true
        current = null
        uiScope.cancel()
        if (receiverRegistered) {
            runCatching { unregisterReceiver(receiver) }
            receiverRegistered = false
        }
        // Si Android nos destruye con la caja en marcha (sin pasar por stop), que nada quede «Conectado».
        if (seqAtDeath >= 0) VpnController.dispatch(VpnEvent.ServiceGone(seqAtDeath))
        runCatching { ops.execute { teardown() } }
        ops.shutdown()
        super.onDestroy()
    }

    /** Parada pedida desde [VpnController] (botón, tile, notificación). */
    internal fun requestStop() {
        enqueue { teardown() }
    }

    // ---- operaciones en orden ----

    /**
     * Encola una operación; al terminar cada una se decide en el hilo principal (el mismo de
     * onStartCommand, así no hay carrera con un arranque nuevo) si el servicio debe irse.
     */
    private fun enqueue(op: () -> Unit) {
        pending.incrementAndGet()
        try {
            ops.execute {
                try {
                    op()
                } catch (e: Throwable) {
                    Logs.fail(TAG, "op", e)
                } finally {
                    pending.decrementAndGet()
                    mainHandler.post { settle() }
                }
            }
        } catch (e: Exception) {
            pending.decrementAndGet()
            Logs.fail(TAG, "servicio ya cerrado", e)
        }
    }

    private fun stillWanted(seq: Long) =
        VpnController.isCurrent(seq) && VpnController.state.value.phase == Phase.Connecting

    private fun doStart(seq: Long) {
        if (!stillWanted(seq)) {
            // Se paró o hubo otro arranque mientras esperaba. Invariante: una caja solo sigue en
            // marcha si su arranque es el vigente.
            if (boxSeq >= 0 && !VpnController.isCurrent(boxSeq)) teardown()
            return
        }
        val saved = LastConfig.load(this)
        if (saved == null) {
            VpnController.dispatch(VpnEvent.EngineFailed(seq, Messages.NO_CONFIG))
            teardown()
            return
        }
        meta = saved.meta
        if (prepare(this) != null) {
            teardown()
            VpnController.dispatch(VpnEvent.PermissionMissing(seq))
            return
        }
        val server = try {
            Engine.ensure(this)
            commandServer ?: CommandServer(this, this).also {
                it.start()
                commandServer = it
            }
        } catch (e: Exception) {
            Logs.fail(TAG, "command server", e)
            teardown()
            VpnController.dispatch(VpnEvent.EngineFailed(seq, e.message))
            return
        }

        DefaultNetworkMonitor.start(this)
        try {
            server.startOrReloadService(saved.config, OverrideOptions())
        } catch (e: Exception) {
            // La unión de sublistas que pasaron el check por separado no se re-comprueba: aquí se ve.
            Logs.fail(TAG, "startOrReloadService", e)
            teardown()
            VpnController.dispatch(VpnStates.startFailure(seq, e.message))
            return
        }
        boxSeq = seq
        VpnController.dispatch(VpnEvent.EngineStarted(seq))
        if (!(VpnController.isCurrent(seq) && VpnController.state.value.phase == Phase.Connected)) {
            // Superado mientras arrancaba (parada, revocación, tiempo agotado).
            teardown()
            return
        }
        status?.close()
        status = StatusClient(seq).also { it.connect() }
        Log.i(TAG, "caja en marcha (seq $seq)")
    }

    /** Desmonta todo lo de libbox y el túnel; idempotente. Solo en el hilo de operaciones. */
    private fun teardown() {
        status?.close()
        status = null
        val pfd = fileDescriptor
        if (pfd != null) {
            runCatching { pfd.close() }
            fileDescriptor = null
        }
        DefaultNetworkMonitor.stop()
        commandServer?.let { server ->
            runCatching { server.closeService() }.onFailure {
                runCatching { server.setError("android: close service: ${it.message}") }
            }
            runCatching { server.close() }
        }
        commandServer = null
        boxSeq = -1
    }

    /** Hilo principal: si no queda caja ni operaciones pendientes, quita la notificación y se va. */
    private fun settle() {
        if (destroyed || boxSeq >= 0 || pending.get() > 0) return
        notifier.stop()
        stopSelf()
    }

    /** Pide a libbox una prueba de latencia ahora (para el Explorador / la interfaz). */
    internal fun urlTest(tag: String) {
        status?.urlTest(tag)
    }

    // ---- PlatformInterface: lo que necesita un VpnService ----

    override fun autoDetectInterfaceControl(fd: Int) {
        protect(fd)
    }

    override fun openTun(options: TunOptions): Int {
        if (prepare(this) != null) error("android: missing vpn permission")

        val builder = Builder().setSession("Órbita")
        builder.setConfigureIntent(
            PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), Notifier.flags),
        )
        for (op in TunPlan.plan(options.toSpec(), Build.VERSION.SDK_INT)) {
            when (op) {
                is TunOp.Mtu -> builder.setMtu(op.mtu)
                TunOp.Unmetered -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) builder.setMetered(false)
                is TunOp.Address -> builder.addAddress(op.prefix.address, op.prefix.prefix)
                is TunOp.DnsServer -> builder.addDnsServer(op.address)
                is TunOp.Route -> builder.addRoute(op.prefix.address, op.prefix.prefix)
                is TunOp.ExcludeRoute -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    builder.excludeRoute(IpPrefix(InetAddress.getByName(op.prefix.address), op.prefix.prefix))
                }
                is TunOp.AllowApp -> try {
                    builder.addAllowedApplication(op.pkg)
                } catch (e: NameNotFoundException) {
                    Logs.fail(TAG, "addAllowedApplication failed", e)
                }
                is TunOp.DisallowApp -> try {
                    builder.addDisallowedApplication(op.pkg)
                } catch (e: NameNotFoundException) {
                    Logs.fail(TAG, "addDisallowedApplication failed", e)
                }
                is TunOp.SetHttpProxy -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    builder.setHttpProxy(ProxyInfo.buildDirectProxy(op.proxy.server, op.proxy.port, op.proxy.bypass))
                }
            }
        }

        val pfd = builder.establish() ?: error("android: the application is not prepared or is revoked")
        // En una recarga libbox vuelve a abrir el tun: el descriptor anterior ya no sirve.
        val old = fileDescriptor
        fileDescriptor = pfd
        if (old != null) runCatching { old.close() }
        return pfd.fd
    }

    // ---- CommandServerHandler (llamadas del motor) ----

    override fun serviceStop() {
        VpnController.stop(this)
    }

    override fun serviceReload() {
        VpnController.startLast(this)
    }

    override fun getSystemProxyStatus(): SystemProxyStatus? = SystemProxyStatus()

    override fun setSystemProxyEnabled(isEnabled: Boolean) {
    }

    override fun triggerNativeCrash() {
    }

    override fun writeDebugMessage(message: String?) {
        Logs.debug("sing-box") { message ?: "" }
    }

    override fun connectSSHAgent(): Int = -1
}

// ---- TunOptions de libbox → TunSpec puro (TunPlan decide, aquí solo se copia) ----

private fun RoutePrefixIterator?.prefixes(): List<Prefix> {
    if (this == null) return emptyList()
    val list = ArrayList<Prefix>()
    while (hasNext()) {
        val p = next()
        list.add(Prefix(p.address(), p.prefix()))
    }
    return list
}

private fun TunOptions.toSpec(): TunSpec {
    val options = this
    return TunSpec(
        mtu = options.getMTU(),
        inet4Address = options.getInet4Address().prefixes(),
        inet6Address = options.getInet6Address().prefixes(),
        autoRoute = options.getAutoRoute(),
        dnsDisabled = options.getDNSMode()?.value == Libbox.DNSModeDisabled,
        dnsServers = { options.getDNSServerAddress().toList() },
        inet4RouteAddress = options.getInet4RouteAddress().prefixes(),
        inet6RouteAddress = options.getInet6RouteAddress().prefixes(),
        inet4RouteExcludeAddress = options.getInet4RouteExcludeAddress().prefixes(),
        inet6RouteExcludeAddress = options.getInet6RouteExcludeAddress().prefixes(),
        inet4RouteRange = options.getInet4RouteRange().prefixes(),
        inet6RouteRange = options.getInet6RouteRange().prefixes(),
        includePackage = options.getIncludePackage().toList(),
        excludePackage = options.getExcludePackage().toList(),
        httpProxy = if (options.isHTTPProxyEnabled()) {
            HttpProxy(
                options.getHTTPProxyServer(),
                options.getHTTPProxyServerPort(),
                options.getHTTPProxyBypassDomain().toList(),
            )
        } else {
            null
        },
    )
}
