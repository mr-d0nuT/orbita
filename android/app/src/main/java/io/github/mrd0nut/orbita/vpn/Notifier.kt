/*
 * Órbita — adapted from sing-box-for-android (SFA), bg/ServiceNotification.kt.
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

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import io.github.mrd0nut.orbita.MainActivity
import io.github.mrd0nut.orbita.R

/**
 * La notificación en primer plano del servicio (canal «Conexión»): «Conectado desde 🇪🇸 España · 85 ms»
 * bajo la cabecera «Órbita», con la acción «Desconectar». Tras [stop] no se vuelve a publicar nada,
 * así nunca queda una notificación «Conectado» huérfana.
 */
class Notifier(private val service: Service) {
    companion object {
        const val NOTIFICATION_ID = 1
        const val CHANNEL = "conexion"
        /** Difusión (solo a nuestro paquete) que para la VPN: la acción «Desconectar». */
        const val ACTION_CLOSE = "io.github.mrd0nut.orbita.vpn.CLOSE"
        val flags =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    }

    private val lock = Any()
    private var foreground = false
    private var lastText: String? = null
    private val manager = service.getSystemService(NotificationManager::class.java)

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, "Conexión", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Estado de la VPN de Órbita"
                    setShowBadge(false)
                },
            )
        }
    }

    private fun build(state: VpnState, meta: ConnMeta?): android.app.Notification {
        val open = PendingIntent.getActivity(
            service, 0,
            Intent(service, MainActivity::class.java).setFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT),
            flags,
        )
        val close = PendingIntent.getBroadcast(
            service, 0, Intent(ACTION_CLOSE).setPackage(service.packageName), flags,
        )
        return NotificationCompat.Builder(service, CHANNEL)
            .setSmallIcon(R.drawable.ic_orbita)
            .setContentTitle(NotificationText.title(state, meta))
            .setTicker(NotificationText.full(state, meta))
            .setShowWhen(false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(open)
            .addAction(NotificationCompat.Action.Builder(0, "Desconectar", close).build())
            .build()
    }

    /** Pasa el servicio a primer plano (obligatorio tras startForegroundService). Lanza si Android lo impide. */
    fun startForeground(state: VpnState, meta: ConnMeta?) {
        synchronized(lock) {
            ensureChannel()
            // Como SFA: sin tipo explícito → el del manifiesto (systemExempted en Android 14+).
            service.startForeground(NOTIFICATION_ID, build(state, meta))
            foreground = true
            lastText = NotificationText.full(state, meta)
        }
    }

    /** Refleja el estado (solo si sigue en primer plano y el texto cambió). */
    fun update(state: VpnState, meta: ConnMeta?) {
        synchronized(lock) {
            if (!foreground) return
            if (state.phase != Phase.Connected && state.phase != Phase.Connecting) return
            val text = NotificationText.full(state, meta)
            if (text == lastText) return
            lastText = text
            // Sin permiso de notificaciones (Android 13+) esto no muestra nada, pero no falla.
            runCatching { manager.notify(NOTIFICATION_ID, build(state, meta)) }
        }
    }

    fun stop() {
        synchronized(lock) {
            foreground = false
            lastText = null
            ServiceCompat.stopForeground(service, ServiceCompat.STOP_FOREGROUND_REMOVE)
        }
    }
}
