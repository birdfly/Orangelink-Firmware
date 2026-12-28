package expo.modules.orangedfu

import android.app.Activity
import no.nordicsemi.android.dfu.DfuBaseService

/**
 * Foreground DFU service. Declared in the app manifest by the module's config plugin
 * (app.plugin.js) with android:foregroundServiceType="connectedDevice" (Android 14+).
 */
class OrangeDfuService : DfuBaseService() {
  override fun getNotificationTarget(): Class<out Activity>? {
    // Tapping the progress notification opens the app's launcher activity (MainActivity).
    val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return null
    val className = launch.component?.className ?: return null
    return try {
      Class.forName(className).asSubclass(Activity::class.java)
    } catch (e: Exception) {
      null
    }
  }

  override fun isDebug(): Boolean = false
}
