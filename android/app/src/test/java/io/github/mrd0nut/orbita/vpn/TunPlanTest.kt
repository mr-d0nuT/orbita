package io.github.mrd0nut.orbita.vpn

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TunPlanTest {
    private val v4 = Prefix("172.19.0.1", 30)
    private val v6 = Prefix("fdfe:dcba:9876::1", 126)

    /** Lo que libbox pasa para el tun de ConfigBuilder.vpn(): auto_route, dns_mode por defecto (hijack). */
    private fun ourTun(
        dnsDisabled: Boolean = false,
        include: List<String> = emptyList(),
        exclude: List<String> = emptyList(),
        proxy: HttpProxy? = null,
        dnsThrows: Boolean = false,
    ) = TunSpec(
        mtu = 9000,
        inet4Address = listOf(v4),
        inet6Address = listOf(v6),
        autoRoute = true,
        dnsDisabled = dnsDisabled,
        dnsServers = { if (dnsThrows) error("no debería leerse") else listOf("172.19.0.2") },
        inet4RouteRange = listOf(Prefix("0.0.0.0", 1), Prefix("128.0.0.0", 1)),
        inet6RouteRange = listOf(Prefix("::", 1), Prefix("8000::", 1)),
        includePackage = include,
        excludePackage = exclude,
        httpProxy = proxy,
    )

    private inline fun <reified T : TunOp> List<TunOp>.of(): List<T> = filterIsInstance<T>()

    @Test fun mtuFirstThenAddressesInOrder() {
        val ops = TunPlan.plan(ourTun(), 35)
        assertEquals(TunOp.Mtu(9000), ops.first())
        assertEquals(listOf(TunOp.Address(v4), TunOp.Address(v6)), ops.of<TunOp.Address>())
    }

    @Test fun unmeteredOnlyFromAndroid10() {
        assertTrue(TunOp.Unmetered in TunPlan.plan(ourTun(), 29))
        assertFalse(TunOp.Unmetered in TunPlan.plan(ourTun(), 28))
    }

    @Test fun android13UsesDefaultRoutesWhenNoExplicitRoutes() {
        val routes = TunPlan.plan(ourTun(), 33).of<TunOp.Route>()
        assertEquals(listOf(TunOp.Route(Prefix("0.0.0.0", 0)), TunOp.Route(Prefix("::", 0))), routes)
    }

    @Test fun android13UsesExplicitRoutesAndExcludes() {
        val spec = TunSpec(
            mtu = 1500, inet4Address = listOf(v4), autoRoute = true,
            inet4RouteAddress = listOf(Prefix("10.0.0.0", 8)),
            inet4RouteExcludeAddress = listOf(Prefix("192.168.0.0", 16)),
            inet6RouteExcludeAddress = listOf(Prefix("fc00::", 7)),
        )
        val ops = TunPlan.plan(spec, 34)
        assertEquals(listOf(TunOp.Route(Prefix("10.0.0.0", 8))), ops.of<TunOp.Route>())
        assertEquals(
            listOf(TunOp.ExcludeRoute(Prefix("192.168.0.0", 16)), TunOp.ExcludeRoute(Prefix("fc00::", 7))),
            ops.of<TunOp.ExcludeRoute>(),
        )
    }

    @Test fun beforeAndroid13UsesRouteRangesAndNeverExcludes() {
        val spec = TunSpec(
            mtu = 9000, inet4Address = listOf(v4), inet6Address = listOf(v6), autoRoute = true,
            inet4RouteRange = listOf(Prefix("0.0.0.0", 1), Prefix("128.0.0.0", 1)),
            inet6RouteRange = listOf(Prefix("::", 1)),
            inet4RouteExcludeAddress = listOf(Prefix("192.168.0.0", 16)),
        )
        val ops = TunPlan.plan(spec, 32)
        assertEquals(
            listOf(Prefix("0.0.0.0", 1), Prefix("128.0.0.0", 1), Prefix("::", 1)),
            ops.of<TunOp.Route>().map { it.prefix },
        )
        assertTrue(ops.of<TunOp.ExcludeRoute>().isEmpty())
    }

    @Test fun dnsServersUnlessDnsModeDisabled() {
        assertEquals(listOf(TunOp.DnsServer("172.19.0.2")), TunPlan.plan(ourTun(), 35).of<TunOp.DnsServer>())
        // Con dns_mode disabled ni se pregunta (en libbox puede lanzar).
        assertTrue(TunPlan.plan(ourTun(dnsDisabled = true, dnsThrows = true), 35).of<TunOp.DnsServer>().isEmpty())
    }

    @Test fun withoutAutoRouteNoRoutesNoDnsNoApps() {
        val spec = TunSpec(
            mtu = 1500, inet4Address = listOf(v4), autoRoute = false,
            dnsServers = { error("no debería leerse") },
            inet4RouteRange = listOf(Prefix("0.0.0.0", 1)), excludePackage = listOf("a.b"),
        )
        val ops = TunPlan.plan(spec, 35)
        assertEquals(listOf(TunOp.Mtu(1500), TunOp.Unmetered, TunOp.Address(v4)), ops)
    }

    @Test fun perAppIncludeWinsOverExclude() {
        val both = TunPlan.plan(ourTun(include = listOf("a.b"), exclude = listOf("c.d")), 35)
        assertEquals(listOf(TunOp.AllowApp("a.b")), both.of<TunOp.AllowApp>())
        assertTrue(both.of<TunOp.DisallowApp>().isEmpty())
        val ex = TunPlan.plan(ourTun(exclude = listOf("c.d", "e.f")), 35)
        assertEquals(listOf(TunOp.DisallowApp("c.d"), TunOp.DisallowApp("e.f")), ex.of<TunOp.DisallowApp>())
    }

    @Test fun httpProxyOnlyFromAndroid10() {
        val p = HttpProxy("127.0.0.1", 2080, listOf("localhost"))
        assertEquals(listOf(TunOp.SetHttpProxy(p)), TunPlan.plan(ourTun(proxy = p), 29).of<TunOp.SetHttpProxy>())
        assertTrue(TunPlan.plan(ourTun(proxy = p), 28).of<TunOp.SetHttpProxy>().isEmpty())
        assertTrue(TunPlan.plan(ourTun(), 35).of<TunOp.SetHttpProxy>().isEmpty())
    }

    @Test fun minSdkPlanIsComplete() {
        // Android 7 (minSdk 24): sin setMetered ni excludeRoute, rutas por rangos.
        val ops = TunPlan.plan(ourTun(), 24)
        assertEquals(TunOp.Mtu(9000), ops[0])
        assertFalse(TunOp.Unmetered in ops)
        assertEquals(4, ops.of<TunOp.Route>().size)
        assertEquals(1, ops.of<TunOp.DnsServer>().size)
    }
}
