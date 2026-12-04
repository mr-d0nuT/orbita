package io.github.mrd0nut.orbita.vpn

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class VpnStateTest {
    private val es = ConnMeta("ES", "España")

    private fun run(vararg events: VpnEvent, from: Machine = Machine()): Machine =
        events.fold(from) { m, e -> VpnStates.reduce(m, e) }

    private fun connecting(): Machine = run(VpnEvent.StartRequested(es))

    private fun connected(): Machine {
        val m = connecting()
        return run(VpnEvent.EngineStarted(m.seq), from = m)
    }

    // ---- camino feliz ----

    @Test fun startGoesConnectingThenConnected() {
        val c = connecting()
        assertEquals(Phase.Connecting, c.state.phase)
        assertEquals("ES", c.state.cc)
        assertNull(c.state.error)
        val ok = run(VpnEvent.EngineStarted(c.seq), from = c)
        assertEquals(Phase.Connected, ok.state.phase)
        assertEquals("ES", ok.state.cc)
    }

    @Test fun startClearsPreviousErrorAndCounters() {
        val failed = run(VpnEvent.Revoked)
        assertNotNull(failed.state.error)
        val again = run(VpnEvent.StartRequested(es), from = failed)
        assertEquals(VpnState(Phase.Connecting, cc = "ES"), again.state)
    }

    @Test fun groupsAndTrafficOnlyWhileConnectedAndCurrent() {
        val m = connected()
        val g = run(VpnEvent.Groups(m.seq, "s-1", mapOf("s-0" to 120, "s-1" to 85)), VpnEvent.Traffic(m.seq, 10, 20), from = m)
        assertEquals("s-1", g.state.activeTag)
        assertEquals(85, g.state.delays["s-1"])
        assertEquals(10L, g.state.upBytes)
        assertEquals(20L, g.state.downBytes)
        // De un arranque anterior: ignorado.
        val stale = run(VpnEvent.Groups(m.seq - 1, "s-9", emptyMap()), from = g)
        assertSame(g, stale)
        // Mientras conecta: ignorado.
        val c = connecting()
        assertSame(c, run(VpnEvent.Traffic(c.seq, 1, 1), from = c))
    }

    @Test fun stopGoesIdleWithoutError() {
        val m = run(VpnEvent.StopRequested, from = connected())
        assertEquals(VpnState(Phase.Idle), m.state)
    }

    // ---- Review Focus 1: permiso denegado o revocado → Idle + mensaje, nunca «Conectando» ----

    @Test fun permissionMissingAtStartGoesIdleWithSpanishError() {
        val c = connecting()
        val m = run(VpnEvent.PermissionMissing(c.seq), from = c)
        assertEquals(Phase.Idle, m.state.phase)
        assertEquals(Messages.PERMISSION_MISSING, m.state.error)
    }

    @Test fun userCancelsConsentGoesIdleWithError() {
        val m = run(VpnEvent.PermissionDenied, from = connecting())
        assertEquals(Phase.Idle, m.state.phase)
        assertEquals(Messages.PERMISSION_DENIED, m.state.error)
        // Con un túnel ya levantado, un «Cancelar» tardío no lo da por caído.
        val up = connected()
        assertSame(up, run(VpnEvent.PermissionDenied, from = up))
    }

    @Test fun revokeFromAnyPhaseGoesIdleWithError() {
        for (from in listOf(connecting(), connected())) {
            val m = run(VpnEvent.Revoked, from = from)
            assertEquals(Phase.Idle, m.state.phase)
            assertEquals(Messages.REVOKED, m.state.error)
            assertTrue(m.state.error!!.contains("Otra VPN"))
        }
    }

    @Test fun revokeInvalidatesTheStartInFlight() {
        val c = connecting()
        val revoked = run(VpnEvent.Revoked, from = c)
        // El arranque que estaba en marcha termina después: no puede resucitar «Conectado».
        val late = run(VpnEvent.EngineStarted(c.seq), from = revoked)
        assertEquals(Phase.Idle, late.state.phase)
        assertEquals(Messages.REVOKED, late.state.error)
    }

    @Test fun openTunWithoutPermissionIsClassifiedAsPermission() {
        assertEquals(VpnEvent.PermissionMissing(7), VpnStates.startFailure(7, "start or reload service: android: missing vpn permission"))
        assertEquals(VpnEvent.PermissionMissing(7), VpnStates.startFailure(7, "android: the application is not prepared or is revoked"))
        assertEquals(VpnEvent.EngineFailed(7, "decode config: x"), VpnStates.startFailure(7, "decode config: x"))
    }

    @Test fun engineFailureGoesErrorWithReadableMessage() {
        val c = connecting()
        val m = run(VpnEvent.EngineFailed(c.seq, "start or reload service:\n  bad   outbound"), from = c)
        assertEquals(Phase.Error, m.state.phase)
        assertEquals("No se pudo arrancar la conexión: start or reload service: bad outbound", m.state.error)
        assertEquals("No se pudo arrancar la conexión.", Messages.engine(null))
        assertTrue(Messages.engine("x".repeat(1000)).length < 260)
    }

    @Test fun timeoutLeavesConnecting() {
        val c = connecting()
        val m = run(VpnEvent.Timeout(c.seq), from = c)
        assertEquals(Phase.Error, m.state.phase)
        assertEquals(Messages.TIMEOUT, m.state.error)
        // El arranque que por fin termina ya no cuenta.
        assertEquals(Phase.Error, run(VpnEvent.EngineStarted(c.seq), from = m).state.phase)
        // Un timeout de un arranque viejo no toca uno nuevo.
        val newer = run(VpnEvent.StartRequested(es), from = c)
        assertSame(newer, run(VpnEvent.Timeout(c.seq), from = newer))
    }

    @Test fun stopDuringConnectingWinsOverLateEngineStart() {
        val c = connecting()
        val stopped = run(VpnEvent.StopRequested, from = c)
        val late = run(VpnEvent.EngineStarted(c.seq), VpnEvent.EngineFailed(c.seq, "x"), from = stopped)
        assertEquals(VpnState(Phase.Idle), late.state)
    }

    @Test fun everyEventSequenceFromConnectingEndsOutsideConnectingOrIsCurrentStart() {
        // Cualquier desenlace de un arranque saca de «Conectando».
        val c = connecting()
        val outcomes = listOf(
            VpnEvent.EngineStarted(c.seq), VpnEvent.EngineFailed(c.seq, null), VpnEvent.PermissionMissing(c.seq),
            VpnEvent.PermissionDenied, VpnEvent.Revoked, VpnEvent.Timeout(c.seq), VpnEvent.ServiceGone(c.seq),
            VpnEvent.StopRequested, VpnEvent.Rejected(Messages.NO_CONFIG),
        )
        for (e in outcomes) {
            assertTrue("$e deja en Conectando", run(e, from = c).state.phase != Phase.Connecting)
        }
    }

    @Test fun rejectedWhileConnectedKeepsTunnelAndReportsError() {
        val up = connected()
        val m = run(VpnEvent.Rejected("ningún servidor"), from = up)
        assertEquals(Phase.Connected, m.state.phase)
        assertEquals("ningún servidor", m.state.error)
        val idle = run(VpnEvent.Rejected(Messages.NO_CONFIG))
        assertEquals(Phase.Error, idle.state.phase)
        assertEquals(Messages.NO_CONFIG, idle.state.error)
    }

    // ---- Review Focus 4: al recrear la actividad, el estado se contrasta con el servicio ----

    @Test fun reconcileKeepsStateWhenServiceAlive() {
        val up = connected()
        assertSame(up, VpnStates.reconcile(up, serviceAlive = true, connectingForMs = 0))
    }

    @Test fun reconcileDropsConnectedWhenServiceIsGone() {
        val m = VpnStates.reconcile(connected(), serviceAlive = false, connectingForMs = 0)
        assertEquals(Phase.Idle, m.state.phase)
        assertEquals(Messages.GONE, m.state.error)
    }

    @Test fun reconcileGivesTheServiceTimeToBeCreated() {
        val c = connecting()
        assertSame(c, VpnStates.reconcile(c, serviceAlive = false, connectingForMs = 1_000))
        val m = VpnStates.reconcile(c, serviceAlive = false, connectingForMs = VpnStates.SERVICE_GRACE_MS + 1)
        assertEquals(Phase.Idle, m.state.phase)
    }

    @Test fun freshProcessIsIdle() {
        // Proceso nuevo tras morir: nada en marcha, «Sin proteger», y reconciliar no cambia nada.
        val fresh = Machine()
        assertEquals(Phase.Idle, fresh.state.phase)
        assertSame(fresh, VpnStates.reconcile(fresh, serviceAlive = false, connectingForMs = 0))
    }

    @Test fun serviceGoneOnlyForCurrentRun() {
        val up = connected()
        assertEquals(Phase.Idle, run(VpnEvent.ServiceGone(up.seq), from = up).state.phase)
        // El servicio viejo que muere después de un arranque nuevo no lo tumba.
        val newer = run(VpnEvent.StartRequested(es), from = up)
        assertSame(newer, run(VpnEvent.ServiceGone(up.seq), from = newer))
    }

    // ---- grupos de libbox ----

    @Test fun groupsSummaryUsesAutoSelectionAndMeasuredDelays() {
        val (active, delays) = GroupsView.summarize(listOf(
            GroupInfo("auto", "urltest", "s-2", listOf("s-0" to 0, "s-1" to 140, "s-2" to 85)),
        ))
        assertEquals("s-2", active)
        assertEquals(mapOf("s-1" to 140, "s-2" to 85), delays)
        assertEquals(null to emptyMap<String, Int>(), GroupsView.summarize(emptyList()))
        assertEquals("s-0", GroupsView.summarize(listOf(GroupInfo("otro", "urltest", "s-0", emptyList()))).first)
    }

    // ---- notificación y tile ----

    @Test fun flagFromCountryCode() {
        assertEquals("🇪🇸", NotificationText.flag("ES"))
        assertEquals("🇪🇸", NotificationText.flag("es"))
        assertEquals("", NotificationText.flag("E"))
        assertEquals("", NotificationText.flag("E1"))
        assertEquals("", NotificationText.flag(null))
    }

    @Test fun notificationTextConnectedWithLatency() {
        val st = VpnState(Phase.Connected, cc = "ES", activeTag = "s-1", delays = mapOf("s-1" to 85))
        assertEquals("Órbita · Conectado desde 🇪🇸 España · 85 ms", NotificationText.full(st, es))
        assertEquals("Conectado desde 🇪🇸 España · 85 ms", NotificationText.title(st, es))
        assertEquals("🇪🇸 España · 85 ms", NotificationText.tileSubtitle(st, es))
    }

    @Test fun notificationTextWithoutMeasurementYet() {
        val st = VpnState(Phase.Connected, cc = "ES", activeTag = "s-1", delays = mapOf("s-1" to 0))
        assertEquals("Órbita · Conectado desde 🇪🇸 España", NotificationText.full(st, es))
        assertEquals("Conectando con 🇪🇸 España…", NotificationText.title(VpnState(Phase.Connecting, cc = "ES"), es))
        assertEquals("Sin proteger", NotificationText.title(VpnState(), null))
        // Sin nombre del país: el código.
        assertEquals("Conectado desde 🇩🇪 DE", NotificationText.title(VpnState(Phase.Connected, cc = "DE"), null))
    }

    // ---- última conexión guardada ----

    @Test fun savedConnectionRoundTrip() {
        val saved = SavedConn("{\"log\":{}}", es)
        val back = SavedConn.decode(saved.encode())!!
        assertEquals("{\"log\":{}}", back.config)
        assertEquals(es, back.meta)
        assertNull(SavedConn.decode("no es json"))
        assertNull(SavedConn.decode("{\"config\":\"\"}"))
    }

    @Test fun clearErrorForgetsTheOldErrorSoAnIdenticalFailureIsANewEvent() {
        val denied = run(VpnEvent.PermissionDenied)
        assertEquals(Messages.PERMISSION_DENIED, denied.state.error)
        val cleared = run(VpnEvent.ClearError, from = denied)
        assertNull(cleared.state.error)
        assertEquals(Phase.Idle, cleared.state.phase)
        assertEquals(denied.seq, cleared.seq)
        val again = run(VpnEvent.PermissionDenied, from = cleared)
        assertEquals(Messages.PERMISSION_DENIED, again.state.error)
        assertTrue(again.state != cleared.state)
        assertSame(cleared, run(VpnEvent.ClearError, from = cleared))
        val up = connected()
        assertSame(up, run(VpnEvent.ClearError, from = up))
    }

    @Test fun clearErrorTurnsAnErrorPhaseIntoIdle() {
        val failed = run(VpnEvent.StartRequested(es), VpnEvent.Timeout(1)).let { it }
        val err = run(VpnEvent.Rejected("boom"))
        assertEquals(Phase.Error, err.state.phase)
        val cleared = run(VpnEvent.ClearError, from = err)
        assertEquals(VpnState(Phase.Idle), cleared.state)
        assertEquals(err.seq, cleared.seq)
        assertTrue(failed.state.phase == Phase.Error || failed.state.phase == Phase.Connecting)
    }
}
