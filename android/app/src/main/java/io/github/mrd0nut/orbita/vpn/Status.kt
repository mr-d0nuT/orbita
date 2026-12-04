/*
 * Órbita — adapted from sing-box-for-android (SFA), utils/CommandClient.kt.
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

import io.nekohasekai.libbox.CommandClient
import io.nekohasekai.libbox.CommandClientHandler
import io.nekohasekai.libbox.CommandClientOptions
import io.nekohasekai.libbox.ConnectionEvents
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.LogIterator
import io.nekohasekai.libbox.OutboundGroupItemIterator
import io.nekohasekai.libbox.OutboundGroupIterator
import io.nekohasekai.libbox.StatusMessage
import io.nekohasekai.libbox.StringIterator
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Cliente de mando de libbox (mismo proceso, socket unix en basePath) suscrito a grupos y estado:
 * alimenta [VpnController] con la salida activa, las latencias de URLTest y el tráfico total.
 * Cada conexión lleva una «época» (como en SFA): los avisos de un cliente viejo se descartan.
 */
class StatusClient(private val seq: Long) {
    private companion object {
        const val TAG = "OrbitaStatus"
        const val MAX_RETRIES = 3
    }

    private val lock = Any()
    private var epoch = 0
    private var client: CommandClient? = null
    private var closed = false
    private var retries = 0
    private val worker = Executors.newSingleThreadScheduledExecutor { Thread(it, "orbita-status") }

    /** Conecta en segundo plano (connect() de libbox bloquea mientras reintenta). */
    fun connect() {
        runCatching { worker.execute { connectNow() } }
    }

    private fun connectNow() {
        val myEpoch: Int
        val previous: CommandClient?
        synchronized(lock) {
            if (closed) return
            myEpoch = ++epoch
            previous = client
            client = null
        }
        previous?.let { runCatching { it.disconnect() } }
        val options = CommandClientOptions()
        options.addCommand(Libbox.CommandGroup)
        options.addCommand(Libbox.CommandStatus)
        options.statusInterval = 1_000_000_000L // ns
        val newClient = CommandClient(Handler(myEpoch), options)
        try {
            newClient.connect()
        } catch (e: Exception) {
            Logs.fail(TAG, "connect failed", e)
            scheduleRetry(myEpoch)
            return
        }
        val stale = synchronized(lock) {
            if (closed || myEpoch != epoch) {
                true
            } else {
                client = newClient
                false
            }
        }
        if (stale) runCatching { newClient.disconnect() }
    }

    private fun scheduleRetry(fromEpoch: Int) {
        synchronized(lock) {
            if (closed || fromEpoch != epoch || retries >= MAX_RETRIES) return
            retries++
        }
        runCatching { worker.schedule({ connectNow() }, 2, TimeUnit.SECONDS) }
    }

    /** Pide a libbox una prueba de latencia ya (grupo «auto» o una salida concreta). */
    fun urlTest(tag: String = GroupsView.AUTO) {
        // Tras close() el ejecutor ya no acepta tareas (RejectedExecutionException): se ignora.
        runCatching {
            worker.execute {
                val c = synchronized(lock) { client } ?: return@execute
                try {
                    c.urlTest(tag)
                } catch (e: Exception) {
                    Logs.fail(TAG, "urlTest", e)
                }
            }
        }
    }

    fun close() {
        val c: CommandClient?
        synchronized(lock) {
            closed = true
            epoch++
            c = client
            client = null
        }
        runCatching { worker.execute { c?.let { runCatching { it.disconnect() } } } }
        worker.shutdown()
    }

    private fun isActive(e: Int) = synchronized(lock) { !closed && e == epoch }

    private inner class Handler(private val myEpoch: Int) : CommandClientHandler {
        override fun connected() {
            if (!isActive(myEpoch)) return
            synchronized(lock) { retries = 0 }
            Logs.debug(TAG) { "connected" }
        }

        override fun disconnected(message: String?) {
            if (!isActive(myEpoch)) return
            Logs.debug(TAG) { "disconnected: $message" }
            // Caída inesperada con la caja en marcha: reintentar unas pocas veces.
            if (message != null) scheduleRetry(myEpoch)
        }

        override fun writeGroups(message: OutboundGroupIterator?) {
            if (message == null || !isActive(myEpoch)) return
            val groups = ArrayList<GroupInfo>()
            while (message.hasNext()) {
                val g = message.next()
                val items = ArrayList<Pair<String, Int>>()
                val it = g.items
                while (it.hasNext()) {
                    val item = it.next()
                    items.add(item.tag to item.urlTestDelay)
                }
                groups.add(GroupInfo(g.tag, g.type, g.selected, items))
            }
            val (active, delays) = GroupsView.summarize(groups)
            VpnController.dispatch(VpnEvent.Groups(seq, active, delays))
        }

        override fun writeStatus(message: StatusMessage) {
            if (!isActive(myEpoch)) return
            VpnController.dispatch(VpnEvent.Traffic(seq, message.uplinkTotal, message.downlinkTotal))
        }

        override fun writeOutbounds(message: OutboundGroupItemIterator?) {
        }

        override fun setDefaultLogLevel(level: Int) {
        }

        override fun clearLogs() {
        }

        override fun writeLogs(messageList: LogIterator?) {
        }

        override fun initializeClashMode(modeList: StringIterator, currentMode: String) {
        }

        override fun updateClashMode(newMode: String) {
        }

        override fun writeConnectionEvents(events: ConnectionEvents?) {
        }
    }
}
