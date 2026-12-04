/*
 * Órbita — adapted from sing-box-for-android (SFA), bg/TileService.kt.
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

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.VpnService
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import io.github.mrd0nut.orbita.MainActivity
import io.github.mrd0nut.orbita.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Tile de Ajustes rápidos: conecta con la última conexión guardada o desconecta.
 * Si falta el permiso de VPN (o no hay nada guardado), abre la app para pedirlo.
 */
class OrbitaTile : TileService() {
    private var scope: CoroutineScope? = null

    override fun onStartListening() {
        super.onStartListening()
        // Lo que se pinta es lo que hay de verdad (si el servicio murió, «Sin proteger»).
        VpnController.refresh(this)
        scope?.cancel()
        scope = MainScope().also { s ->
            s.launch { VpnController.state.collect { render(it) } }
        }
    }

    override fun onStopListening() {
        scope?.cancel()
        scope = null
        super.onStopListening()
    }

    override fun onClick() {
        if (isLocked) {
            unlockAndRun { toggle() }
        } else {
            toggle()
        }
    }

    private fun toggle() {
        when (VpnController.state.value.phase) {
            Phase.Connected, Phase.Connecting -> VpnController.stop(this)
            Phase.Idle, Phase.Error -> when {
                // Nada guardado: abrir la app para elegir país.
                !LastConfig.exists(this) -> open(Intent(this, MainActivity::class.java))
                // Falta el permiso: el trampolín no exportado muestra el aviso y conecta.
                VpnService.prepare(this) != null ->
                    open(Intent(this, ConnectActivity::class.java).setAction(LaunchPolicy.ACTION_CONNECT_LAST))
                else -> VpnController.startLast(this)
            }
        }
    }

    @SuppressLint("StartActivityAndCollapseDeprecated")
    private fun open(target: Intent) {
        val intent = target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        if (Build.VERSION.SDK_INT >= 34) {
            startActivityAndCollapse(
                PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT),
            )
        } else {
            @Suppress("DEPRECATION")
            startActivityAndCollapse(intent)
        }
    }

    private fun render(state: VpnState) {
        val tile = qsTile ?: return
        tile.label = "Órbita"
        tile.icon = Icon.createWithResource(this, R.drawable.ic_orbita)
        tile.state = when (state.phase) {
            Phase.Connected, Phase.Connecting -> Tile.STATE_ACTIVE
            Phase.Idle, Phase.Error -> Tile.STATE_INACTIVE
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            tile.subtitle = NotificationText.tileSubtitle(state, VpnController.meta)
        }
        tile.updateTile()
    }
}
