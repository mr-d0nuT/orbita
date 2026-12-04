/*
 * Órbita — adapted from sing-box-for-android (SFA), bg/VPNService.kt (openTun).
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

// Las decisiones de VPNService.openTun de SFA, separadas del VpnService.Builder para probarlas en la JVM:
// OrbitaVpnService copia las TunOptions de libbox a un TunSpec y aplica al Builder la lista de TunOp.

data class Prefix(val address: String, val prefix: Int)

data class HttpProxy(val server: String, val port: Int, val bypass: List<String>)

class TunSpec(
    val mtu: Int,
    val inet4Address: List<Prefix> = emptyList(),
    val inet6Address: List<Prefix> = emptyList(),
    val autoRoute: Boolean = false,
    val dnsDisabled: Boolean = false,
    /** Perezoso: en libbox `getDNSServerAddress()` puede lanzar, y SFA solo lo lee si hace falta. */
    val dnsServers: () -> List<String> = { emptyList() },
    val inet4RouteAddress: List<Prefix> = emptyList(),
    val inet6RouteAddress: List<Prefix> = emptyList(),
    val inet4RouteExcludeAddress: List<Prefix> = emptyList(),
    val inet6RouteExcludeAddress: List<Prefix> = emptyList(),
    val inet4RouteRange: List<Prefix> = emptyList(),
    val inet6RouteRange: List<Prefix> = emptyList(),
    val includePackage: List<String> = emptyList(),
    val excludePackage: List<String> = emptyList(),
    val httpProxy: HttpProxy? = null,
)

sealed interface TunOp {
    data class Mtu(val mtu: Int) : TunOp
    data object Unmetered : TunOp
    data class Address(val prefix: Prefix) : TunOp
    data class DnsServer(val address: String) : TunOp
    data class Route(val prefix: Prefix) : TunOp
    /** Solo API 33+ (`Builder.excludeRoute(IpPrefix)`). */
    data class ExcludeRoute(val prefix: Prefix) : TunOp
    data class AllowApp(val pkg: String) : TunOp
    data class DisallowApp(val pkg: String) : TunOp
    data class SetHttpProxy(val proxy: HttpProxy) : TunOp
}

object TunPlan {
    const val Q = 29
    const val TIRAMISU = 33

    fun plan(spec: TunSpec, sdk: Int): List<TunOp> {
        val ops = ArrayList<TunOp>()
        ops.add(TunOp.Mtu(spec.mtu))
        if (sdk >= Q) ops.add(TunOp.Unmetered)
        spec.inet4Address.forEach { ops.add(TunOp.Address(it)) }
        spec.inet6Address.forEach { ops.add(TunOp.Address(it)) }

        if (spec.autoRoute) {
            if (!spec.dnsDisabled) spec.dnsServers().forEach { ops.add(TunOp.DnsServer(it)) }

            if (sdk >= TIRAMISU) {
                if (spec.inet4RouteAddress.isNotEmpty()) {
                    spec.inet4RouteAddress.forEach { ops.add(TunOp.Route(it)) }
                } else if (spec.inet4Address.isNotEmpty()) {
                    ops.add(TunOp.Route(Prefix("0.0.0.0", 0)))
                }
                if (spec.inet6RouteAddress.isNotEmpty()) {
                    spec.inet6RouteAddress.forEach { ops.add(TunOp.Route(it)) }
                } else if (spec.inet6Address.isNotEmpty()) {
                    ops.add(TunOp.Route(Prefix("::", 0)))
                }
                spec.inet4RouteExcludeAddress.forEach { ops.add(TunOp.ExcludeRoute(it)) }
                spec.inet6RouteExcludeAddress.forEach { ops.add(TunOp.ExcludeRoute(it)) }
            } else {
                spec.inet4RouteRange.forEach { ops.add(TunOp.Route(it)) }
                spec.inet6RouteRange.forEach { ops.add(TunOp.Route(it)) }
            }

            // Android no admite mezclar addAllowedApplication y addDisallowedApplication en el mismo Builder:
            // si hay lista de incluidas, manda ella (SFA nunca pasa las dos a la vez).
            if (spec.includePackage.isNotEmpty()) {
                spec.includePackage.forEach { ops.add(TunOp.AllowApp(it)) }
            } else {
                spec.excludePackage.forEach { ops.add(TunOp.DisallowApp(it)) }
            }
        }

        val proxy = spec.httpProxy
        if (proxy != null && sdk >= Q) ops.add(TunOp.SetHttpProxy(proxy))
        return ops
    }
}
