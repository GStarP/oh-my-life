package app.ohmylife.android

import android.os.Bundle
import android.view.WindowManager
import androidx.appcompat.app.AppCompatDelegate
import com.getcapacitor.BridgeActivity
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

class MainActivity : BridgeActivity() {
    override fun onCreate(state: Bundle?) {
        registerPlugin(AppearancePlugin::class.java)
        registerPlugin(ImagesPlugin::class.java)
        registerPlugin(AppUpdatePlugin::class.java)
        super.onCreate(state)
    }
}

@CapacitorPlugin(name = "Appearance")
class AppearancePlugin : Plugin() {
    @PluginMethod
    fun apply(call: PluginCall) {
        val dark = call.getBoolean("dark") == true
        activity.runOnUiThread {
            activity.delegate.localNightMode = if (dark) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_NO
            call.resolve()
        }
    }

    @PluginMethod
    fun keepAwake(call: PluginCall) {
        val awake = call.getBoolean("awake") == true
        activity.runOnUiThread {
            if (awake) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            call.resolve()
        }
    }
}
