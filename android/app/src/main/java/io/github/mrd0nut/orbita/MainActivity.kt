package io.github.mrd0nut.orbita

import android.app.Activity
import android.os.Bundle
import android.util.Log
import android.webkit.WebView
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.SetupOptions

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setupLibbox()
        setContentView(WebView(this))
    }

    private fun setupLibbox() {
        if (libboxReady) return
        try {
            val options = SetupOptions()
            options.basePath = filesDir.path
            options.workingPath = (getExternalFilesDir(null) ?: filesDir).path
            options.tempPath = cacheDir.path
            Libbox.setup(options)
            libboxReady = true
            Log.i(TAG, "libbox ${Libbox.version()}")
        } catch (e: Exception) {
            Log.e(TAG, "libbox setup failed", e)
        }
    }

    private companion object {
        const val TAG = "Orbita"
        // Libbox.setup() una sola vez por proceso.
        @Volatile var libboxReady = false
    }
}
