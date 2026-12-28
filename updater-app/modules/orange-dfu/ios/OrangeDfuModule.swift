import ExpoModulesCore
import NordicDFU
import CoreBluetooth

/// Options passed from JS `startDfu(...)`.
struct StartDfuOptions: Record {
  /// CBPeripheral.identifier (UUID string) as reported by react-native-ble-plx.
  @Field var deviceId: String = ""
  /// file:// URI of a local DFU .zip.
  @Field var fileUri: String = ""
  /// Name the bootloader should advertise after the buttonless jump (<= 18 UTF-8 bytes on iOS).
  @Field var alternativeAdvertisingName: String? = nil
  /// Packet Receipt Notification interval.
  @Field var packetReceiptNotifications: Int = 12
  /// Delay before creating each data object, in milliseconds.
  @Field var prepareDataObjectDelayMs: Double = 300
}

final class DfuBusyException: Exception, @unchecked Sendable {
  override var reason: String { "A DFU operation is already running" }
}

final class InvalidArgumentException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "Invalid argument: \(param)" }
}

final class DfuStartException: GenericException<String>, @unchecked Sendable {
  override var reason: String { "Could not start DFU: \(param)" }
}

/// NSObject bridge for the @objc Nordic delegate protocols.
final class DfuEventBridge: NSObject, DFUServiceDelegate, DFUProgressDelegate, LoggerDelegate {
  var onState: ((DFUState) -> Void)?
  var onError: ((DFUError, String) -> Void)?
  var onProgress: ((Int, Int, Int, Double, Double) -> Void)?
  var onLog: ((LogLevel, String) -> Void)?

  func dfuStateDidChange(to state: DFUState) { onState?(state) }

  func dfuError(_ error: DFUError, didOccurWithMessage message: String) { onError?(error, message) }

  func dfuProgressDidChange(for part: Int, outOf totalParts: Int, to progress: Int,
                            currentSpeedBytesPerSecond: Double, avgSpeedBytesPerSecond: Double) {
    onProgress?(part, totalParts, progress, currentSpeedBytesPerSecond, avgSpeedBytesPerSecond)
  }

  func logWith(_ level: LogLevel, message: String) { onLog?(level, message) }
}

public class OrangeDfuModule: Module {
  private var controller: DFUServiceController?
  private var initiator: DFUServiceInitiator?
  private var bridge: DfuEventBridge?

  public func definition() -> ModuleDefinition {
    Name("OrangeDfu")

    Events("onProgress", "onState", "onError", "onLog")

    AsyncFunction("startDfu") { (options: StartDfuOptions) in
      if self.controller != nil {
        throw DfuBusyException()
      }
      guard let uuid = UUID(uuidString: options.deviceId) else {
        throw InvalidArgumentException("deviceId")
      }
      guard let url = OrangeDfuModule.fileURL(from: options.fileUri) else {
        throw InvalidArgumentException("fileUri")
      }
      let firmware: DFUFirmware
      do {
        firmware = try DFUFirmware(urlToZipFile: url)
      } catch {
        throw DfuStartException(error.localizedDescription)
      }

      let bridge = self.makeBridge()

      let initiator = DFUServiceInitiator()
      initiator.delegate = bridge
      initiator.progressDelegate = bridge
      initiator.logger = bridge
      initiator.packetReceiptNotificationParameter = UInt16(max(0, min(options.packetReceiptNotifications, 65535)))
      initiator.dataObjectPreparationDelay = max(0, options.prepareDataObjectDelayMs) / 1000.0
      // After the buttonless jump the bootloader advertises with a new address; the library finds it
      // again by this alternative name (DFUPeripheralSelector name hint).
      initiator.alternativeAdvertisingNameEnabled = true
      initiator.alternativeAdvertisingName = options.alternativeAdvertisingName

      guard let controller = initiator.with(firmware: firmware).start(targetWithIdentifier: uuid) else {
        throw DfuStartException("peripheral not found or invalid initiator state")
      }
      self.bridge = bridge
      self.initiator = initiator
      self.controller = controller
    }.runOnQueue(.main)

    AsyncFunction("abort") { () -> Bool in
      guard let controller = self.controller else { return false }
      return controller.abort()
    }.runOnQueue(.main)

    AsyncFunction("isRunning") { () -> Bool in
      return self.controller != nil
    }.runOnQueue(.main)

    Function("getPreferredLanguages") { () -> [String] in
      return Locale.preferredLanguages
    }
  }

  /// Wires the Nordic delegate callbacks to JS events (kept out of the AsyncFunction closure
  /// so the weak captures are not nested inside a strongly-capturing closure).
  private func makeBridge() -> DfuEventBridge {
    let bridge = DfuEventBridge()
    bridge.onState = { [weak self] state in self?.handleState(state) }
    bridge.onError = { [weak self] error, message in self?.handleError(error, message) }
    bridge.onProgress = { [weak self] part, total, percent, _, avg in
      self?.sendEvent("onProgress", [
        "percent": percent,
        "currentPart": part,
        "partsTotal": total,
        "avgSpeed": avg
      ])
    }
    bridge.onLog = { [weak self] level, message in
      if level.rawValue >= LogLevel.application.rawValue {
        self?.sendEvent("onLog", ["level": level.rawValue, "message": message])
      }
    }
    return bridge
  }

  /// Accepts `file://` URIs (percent-encoded or not, e.g. paths with spaces / Chinese) and plain paths.
  static func fileURL(from uri: String) -> URL? {
    if let url = URL(string: uri), url.isFileURL { return url }
    if uri.hasPrefix("file://") {
      let raw = String(uri.dropFirst("file://".count))
      let path = raw.removingPercentEncoding ?? raw
      return path.hasPrefix("/") ? URL(fileURLWithPath: path) : nil
    }
    if uri.hasPrefix("/") { return URL(fileURLWithPath: uri) }
    return nil
  }

  private func handleState(_ state: DFUState) {
    let name: String?
    switch state {
    case .connecting: name = "connecting"
    case .starting: name = "starting"
    case .enablingDfuMode: name = "enablingDfuMode"
    case .uploading: name = "uploading"
    case .validating: name = "validating"
    case .disconnecting: name = "disconnecting"
    case .completed: name = "completed"
    case .aborted: name = "aborted"
    case .connected, .disconnected: name = nil
    @unknown default: name = nil
    }
    if let name = name {
      sendEvent("onState", ["state": name])
    }
    if state == .completed || state == .aborted {
      clear()
    }
  }

  private func handleError(_ error: DFUError, _ message: String) {
    sendEvent("onError", ["platform": "ios", "code": error.rawValue, "message": message])
    clear()
  }

  private func clear() {
    controller = nil
    initiator = nil
    bridge = nil
  }
}
