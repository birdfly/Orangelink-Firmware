package expo.modules.orangedfu

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.LocaleList
import java.util.Locale
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import no.nordicsemi.android.dfu.DfuProgressListenerAdapter
import no.nordicsemi.android.dfu.DfuServiceController
import no.nordicsemi.android.dfu.DfuServiceInitiator
import no.nordicsemi.android.dfu.DfuServiceListenerHelper

class StartDfuOptions : Record {
  /** Bluetooth MAC address as reported by react-native-ble-plx. */
  @Field val deviceId: String = ""
  /** file:// or content:// URI of a local DFU .zip. */
  @Field val fileUri: String = ""
  @Field val deviceName: String? = null
  /** Ignored on Android (the library scans for MAC / MAC+1 after the buttonless jump). */
  @Field val alternativeAdvertisingName: String? = null
  @Field val packetReceiptNotifications: Int = 12
  @Field val prepareDataObjectDelayMs: Double = 300.0
  @Field val numberOfRetries: Int = 3
}

class DfuBusyException : CodedException("A DFU operation is already running")

/**
 * Threading: all mutable state below is only touched on the main thread —
 * AsyncFunctions run on Queues.MAIN and DfuServiceListenerHelper delivers listener callbacks through
 * LocalBroadcastManager on the main looper (same model as iOS `.runOnQueue(.main)`).
 * @Volatile is an extra guard for reads from other threads (e.g. module teardown).
 */
class OrangeDfuModule : Module() {
  @Volatile private var controller: DfuServiceController? = null
  @Volatile private var running = false
  @Volatile private var uploadingReported = false

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val listener = object : DfuProgressListenerAdapter() {
    override fun onDeviceConnecting(deviceAddress: String) = state("connecting")
    override fun onDfuProcessStarting(deviceAddress: String) = state("starting")
    override fun onEnablingDfuMode(deviceAddress: String) = state("enablingDfuMode")
    override fun onDfuProcessStarted(deviceAddress: String) = reportUploading()
    override fun onProgressChanged(
      deviceAddress: String,
      percent: Int,
      speed: Float,
      avgSpeed: Float,
      currentPart: Int,
      partsTotal: Int
    ) {
      reportUploading()
      sendEvent(
        "onProgress",
        mapOf(
          "percent" to percent,
          "currentPart" to currentPart,
          "partsTotal" to partsTotal,
          // library reports bytes per millisecond; expose bytes per second like iOS
          "avgSpeed" to (avgSpeed * 1000.0)
        )
      )
    }
    override fun onFirmwareValidating(deviceAddress: String) = state("validating")
    override fun onDeviceDisconnecting(deviceAddress: String?) = state("disconnecting")
    override fun onDfuCompleted(deviceAddress: String) {
      state("completed")
      clear()
    }
    override fun onDfuAborted(deviceAddress: String) {
      state("aborted")
      clear()
    }
    override fun onError(deviceAddress: String, error: Int, errorType: Int, message: String?) {
      sendEvent(
        "onError",
        mapOf("platform" to "android", "code" to error, "errorType" to errorType, "message" to (message ?: ""))
      )
      clear()
    }
  }

  private fun state(name: String) {
    sendEvent("onState", mapOf("state" to name))
  }

  private fun reportUploading() {
    if (!uploadingReported) {
      uploadingReported = true
      state("uploading")
    }
  }

  private fun clear() {
    controller = null
    running = false
    uploadingReported = false
  }

  override fun definition() = ModuleDefinition {
    Name("OrangeDfu")

    Events("onProgress", "onState", "onError", "onLog")

    OnCreate {
      DfuServiceListenerHelper.registerProgressListener(context, listener)
    }

    OnDestroy {
      appContext.reactContext?.let { DfuServiceListenerHelper.unregisterProgressListener(it, listener) }
    }

    AsyncFunction("startDfu") { options: StartDfuOptions ->
      if (running || controller != null) throw DfuBusyException()
      if (options.deviceId.isBlank()) throw CodedException("Invalid argument: deviceId")
      if (options.fileUri.isBlank()) throw CodedException("Invalid argument: fileUri")

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        DfuServiceInitiator.createDfuNotificationChannel(context)
      }
      uploadingReported = false
      val starter = DfuServiceInitiator(options.deviceId)
        .setDeviceName(options.deviceName)
        .setKeepBond(false)
        .setForeground(true)
        .setDisableNotification(false)
        .setPacketsReceiptNotificationsEnabled(true)
        .setPacketsReceiptNotificationsValue(options.packetReceiptNotifications.coerceAtLeast(1))
        .setPrepareDataObjectDelay(options.prepareDataObjectDelayMs.toLong().coerceAtLeast(0L))
        .setNumberOfRetries(options.numberOfRetries.coerceIn(0, 5))
        .setUnsafeExperimentalButtonlessServiceInSecureDfuEnabled(false)
        .setZip(Uri.parse(options.fileUri))
      running = true
      try {
        controller = starter.start(context, OrangeDfuService::class.java)
      } catch (e: Exception) {
        clear()
        throw e
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("abort") {
      val c = controller ?: return@AsyncFunction false
      c.abort()
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("isRunning") {
      running
    }.runOnQueue(Queues.MAIN)

    Function("getPreferredLanguages") {
      val out = mutableListOf<String>()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
        val list: LocaleList = appContext.currentActivity?.resources?.configuration?.locales
          ?: appContext.reactContext?.resources?.configuration?.locales
          ?: LocaleList.getDefault()
        for (i in 0 until list.size()) {
          out.add(list.get(i).toLanguageTag())
        }
      } else {
        out.add(Locale.getDefault().toLanguageTag())
      }
      out
    }
  }
}
