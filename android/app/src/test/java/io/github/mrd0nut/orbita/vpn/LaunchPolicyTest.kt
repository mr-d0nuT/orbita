package io.github.mrd0nut.orbita.vpn

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LaunchPolicyTest {
    private val history = LaunchPolicy.FLAG_LAUNCHED_FROM_HISTORY

    @Test fun flagMatchesAndroid() {
        assertEquals(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY, LaunchPolicy.FLAG_LAUNCHED_FROM_HISTORY)
    }

    @Test fun freshLaunchWithTheActionConnects() {
        assertTrue(LaunchPolicy.shouldConnect(LaunchPolicy.ACTION_CONNECT_LAST, Intent.FLAG_ACTIVITY_NEW_TASK, restored = false))
    }

    @Test fun relaunchFromRecentsNeverReconnects() {
        // Tras desconectar, tocar la tarea en Recientes reenvía el intent original con este flag.
        assertFalse(LaunchPolicy.shouldConnect(LaunchPolicy.ACTION_CONNECT_LAST, history, restored = false))
        assertFalse(LaunchPolicy.shouldConnect(LaunchPolicy.ACTION_CONNECT_LAST, history or Intent.FLAG_ACTIVITY_NEW_TASK, restored = false))
        assertTrue(LaunchPolicy.fromHistory(history))
        assertFalse(LaunchPolicy.fromHistory(0))
    }

    @Test fun recreatedActivityDoesNotRepeat() {
        assertFalse(LaunchPolicy.shouldConnect(LaunchPolicy.ACTION_CONNECT_LAST, 0, restored = true))
    }

    @Test fun anyOtherActionIsIgnored() {
        assertFalse(LaunchPolicy.shouldConnect(null, 0, restored = false))
        assertFalse(LaunchPolicy.shouldConnect(Intent.ACTION_MAIN, 0, restored = false))
        assertFalse(LaunchPolicy.shouldConnect("io.github.mrd0nut.orbita.CONNECT_LAST ", 0, restored = false))
    }
}
