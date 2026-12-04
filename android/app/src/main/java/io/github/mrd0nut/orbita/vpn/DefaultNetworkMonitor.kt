/*******************************************************************************
 *                                                                             *
 *  Copyright (C) 2019 by Max Lv <max.c.lv@gmail.com>                          *
 *  Copyright (C) 2019 by Mygod Studio <contact-shadowsocks-android@mygod.be>  *
 *  Copyright (C) nekohasekai and SagerNet contributors (sing-box-for-android) *
 *                                                                             *
 *  Órbita: adapted from SFA bg/DefaultNetworkMonitor.kt and                   *
 *  bg/DefaultNetworkListener.kt (which comes from shadowsocks-android).       *
 *                                                                             *
 *  This program is free software: you can redistribute it and/or modify       *
 *  it under the terms of the GNU General Public License as published by       *
 *  the Free Software Foundation, either version 3 of the License, or          *
 *  (at your option) any later version.                                        *
 *                                                                             *
 *  This program is distributed in the hope that it will be useful,            *
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of             *
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the              *
 *  GNU General Public License for more details.                               *
 *                                                                             *
 *  You should have received a copy of the GNU General Public License          *
 *  along with this program. If not, see <http://www.gnu.org/licenses/>.       *
 *                                                                             *
 *******************************************************************************/

package io.github.mrd0nut.orbita.vpn

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import io.nekohasekai.libbox.InterfaceUpdateListener
import java.net.NetworkInterface

/**
 * Red por defecto «de verdad» (la física, no nuestra VPN) para libbox: `updateDefaultInterface`
 * cada vez que cambia, y la red que usa [LocalResolver]. Hay que llamar a [start] ANTES de
 * `startOrReloadService` (libbox llama a `startDefaultInterfaceMonitor` al arrancar la caja).
 */
object DefaultNetworkMonitor {
    @Volatile var defaultNetwork: Network? = null
        private set

    @Volatile private var listener: InterfaceUpdateListener? = null
    @Volatile private var connectivity: ConnectivityManager? = null

    fun start(context: Context) {
        val cm = context.applicationContext.getSystemService(ConnectivityManager::class.java)
        connectivity = cm
        DefaultNetworkListener.start(cm, this) {
            defaultNetwork = it
            checkDefaultInterfaceUpdate(it)
        }
        defaultNetwork = cm.activeNetwork
    }

    fun stop() {
        DefaultNetworkListener.stop(this)
    }

    fun setListener(listener: InterfaceUpdateListener?) {
        this.listener = listener
        checkDefaultInterfaceUpdate(defaultNetwork)
    }

    private fun checkDefaultInterfaceUpdate(newNetwork: Network?) {
        val listener = listener ?: return
        val cm = connectivity ?: return
        if (newNetwork != null) {
            for (times in 0 until 10) {
                val linkProperties = cm.getLinkProperties(newNetwork)
                if (linkProperties == null) {
                    Thread.sleep(100)
                    continue
                }
                val interfaceIndex: Int
                try {
                    interfaceIndex = NetworkInterface.getByName(linkProperties.interfaceName).index
                } catch (e: Exception) {
                    Thread.sleep(100)
                    continue
                }
                listener.updateDefaultInterface(linkProperties.interfaceName, interfaceIndex, false, false)
                return
            }
        } else {
            listener.updateDefaultInterface("", -1, false, false)
        }
    }
}

/**
 * Port de DefaultNetworkListener (shadowsocks-android vía SFA) sin el actor de corrutinas:
 * mismo comportamiento (Put/Update/Lost, un registro mientras haya oyentes) con un candado.
 * Los oyentes se llaman fuera del candado, en el hilo del callback (nunca en el principal).
 */
internal object DefaultNetworkListener {
    private val lock = Any()
    private val listeners = mutableMapOf<Any, (Network?) -> Unit>()
    private var network: Network? = null
    private var connectivity: ConnectivityManager? = null

    fun start(cm: ConnectivityManager, key: Any, listener: (Network?) -> Unit) {
        val current: Network?
        synchronized(lock) {
            if (listeners.isEmpty()) {
                connectivity = cm
                register(cm)
            }
            listeners[key] = listener
            current = network
        }
        if (current != null) listener(current)
    }

    fun stop(key: Any) {
        synchronized(lock) {
            if (listeners.isNotEmpty() && listeners.remove(key) != null && listeners.isEmpty()) {
                network = null
                unregister()
            }
        }
    }

    private fun dispatch(value: Network?) {
        val snapshot = synchronized(lock) { listeners.values.toList() }
        snapshot.forEach { it(value) }
    }

    private object Callback : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            synchronized(lock) { DefaultNetworkListener.network = network }
            dispatch(network)
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            // Refrescar con las capacidades nuevas, como el original.
            val same = synchronized(lock) { DefaultNetworkListener.network == network }
            if (same) dispatch(network)
        }

        override fun onLost(network: Network) {
            val lost = synchronized(lock) {
                if (DefaultNetworkListener.network == network) {
                    DefaultNetworkListener.network = null
                    true
                } else {
                    false
                }
            }
            if (lost) dispatch(null)
        }
    }

    private val request =
        NetworkRequest.Builder().apply {
            addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            addCapability(NetworkCapabilities.NET_CAPABILITY_NOT_RESTRICTED)
        }.build()

    private val callbackHandler by lazy {
        Handler(HandlerThread("network-callback").apply { start() }.looper)
    }

    /**
     * Desde Android P, registerDefaultNetworkCallback devuelve la propia VPN: por eso se usa
     * requestNetwork / registerBestMatchingNetworkCallback (requiere CHANGE_NETWORK_STATE).
     */
    private fun register(cm: ConnectivityManager) {
        when {
            Build.VERSION.SDK_INT >= 31 -> cm.registerBestMatchingNetworkCallback(request, Callback, callbackHandler)
            Build.VERSION.SDK_INT >= 28 -> cm.requestNetwork(request, Callback, callbackHandler)
            Build.VERSION.SDK_INT >= 26 -> cm.registerDefaultNetworkCallback(Callback, callbackHandler)
            else -> cm.registerDefaultNetworkCallback(Callback)
        }
    }

    private fun unregister() {
        runCatching { connectivity?.unregisterNetworkCallback(Callback) }
    }
}
