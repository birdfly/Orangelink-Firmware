/**
 * Pure-TS localization catalog and reactive locale store (no React Native / Expo imports).
 * Leaf module: must not import other core modules so constants/version/etc. cannot form import cycles.
 * Supports English ('en') and Simplified Chinese ('zh'); all other locales fall back to English.
 */

export type Locale = 'en' | 'zh';

/**
 * Picks the best supported locale from a prioritized list of BCP-47 / POSIX language tags.
 * Examples: ['zh-Hans-CN'] -> 'zh', ['ja-JP', 'zh-Hant'] -> 'zh', ['en-US', 'zh-CN'] -> 'en', ['de-DE'] -> 'en'.
 */
export function resolveLocale(tags: readonly string[] | null | undefined): Locale {
  if (!tags) return 'en';
  for (const raw of tags) {
    if (typeof raw !== 'string') continue;
    const norm = raw.trim().toLowerCase().replace(/_/g, '-');
    if (!norm) continue;
    const primary = norm.split('-')[0];
    if (primary === 'zh') return 'zh';
    if (primary === 'en') return 'en';
  }
  return 'en';
}

let currentLocale: Locale = 'en';
const listeners = new Set<(locale: Locale) => void>();

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  if (currentLocale === locale) return;
  currentLocale = locale;
  for (const listener of listeners) {
    listener(locale);
  }
}

export function subscribeLocale(listener: (locale: Locale) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface MessageCatalog {
  common: {
    appName: string;
    unknown: string;
    back: string;
    cancel: string;
    retry: string;
    ok: string;
  };
  steps: {
    titles: {
      scan: string;
      device: string;
      upgrade: string;
      result: string;
    };
    short: {
      scan: string;
      device: string;
      upgrade: string;
      result: string;
    };
  };
  packageIssues: {
    ZIP_INVALID: string;
    ZIP_DUPLICATE_ENTRY: string;
    INIT_AMBIGUOUS: string;
    INIT_SIZE_FIELDS_INVALID: string;
    MANIFEST_MISSING: string;
    MANIFEST_INVALID: string;
    NOT_APPLICATION_ONLY: string;
    BIN_MISSING: string;
    DAT_MISSING: string;
    INIT_MALFORMED: string;
    INIT_NOT_SIGNED: string;
    SIGNATURE_TYPE_UNSUPPORTED: string;
    OPCODE_NOT_INIT: string;
    TYPE_NOT_APPLICATION: string;
    HW_VERSION_MISMATCH: (expectedHw: number) => string;
    SD_REQ_MISSING: (expectedSdReqHex: string) => string;
    APP_SIZE_MISMATCH: string;
    HASH_TYPE_UNSUPPORTED: string;
    HASH_MISMATCH: string;
    SIGNATURE_INVALID: string;
    PACKAGE_SHA256_MISMATCH: string;
  };
  checklist: {
    rileyLinkDisconnected: string;
    noActiveBolus: string;
    nearbyAndPhoneCharged: string;
  };
  gate: {
    noPackage: string;
    packageNotVerified: string;
    checklistIncomplete: string;
    recoveryMode: string;
    recoveryHwMismatch: (pkgHw: string, requiredHw: string) => string;
    deviceInfoMissing: string;
    hwUnsupported: (deviceHw: string, requiredHw: string) => string;
    batteryUnknown: string;
    batteryCritical: (battery: number, threshold: number) => string;
    batteryLow: (battery: number) => string;
    packageHwMismatch: (pkgHw: string, deviceHw: string) => string;
    latestTag: string;
    sameVersionConfirmed: (fw: string, latestTag: string) => string;
    sameVersionNeedsConfirm: (fw: string, latestTag: string) => string;
    downgrade: (pkgVersion: string, deviceFw: string) => string;
    unknownVersion: string;
  };
  dfuErrors: {
    remoteReasons: Record<number, string>;
    buttonlessReasons: Record<number, string>;
    legacyError: (code: number) => string;
    genericRemoteError: (code: number) => string;
    genericRemoteHexError: (hexCode: string) => string;
    recoveryHint: (timeoutS: number, advName: string, altPrefix: string) => string;
    rejectedTitle: string;
    rejectedMessage: (reason: string, timeoutS: number) => string;
    packageTitle: string;
    packageMessage: string;
    buttonlessTitle: string;
    buttonlessMessage: (reason: string) => string;
    btOffInterruptedTitle: string;
    interruptedTitle: string;
    btOffPrefix: string;
    beforeBootloaderTitle: string;
    btOffBeforePrefix: string;
    connectFailedPrefix: string;
    beforeBootloaderSuffix: string;
    abortInBootloader: (hint: string) => string;
    abortBeforeBootloader: string;
  };
  postCheck: {
    unverifiedTitle: string;
    unverifiedDetail: string;
    mismatchTitle: string;
    hwMismatchDetail: (readHw: string, requiredHw: string, readFw: string) => string;
    fwMismatchDetail: (readFw: string, pkgVersion: string) => string;
    needsConfirmationTitle: string;
    needsConfirmationDetail: (readFw: string, readHw: string) => string;
    onlineUnknownVersionTitle: string;
    onlineUnknownVersionDetail: (readFw: string, readHw: string) => string;
    successTitle: string;
    successDetail: (readFw: string, readHw: string) => string;
  };
  deviceMatch: {
    targetNotFound: (id: string) => string;
    cannotDeriveAppMac: string;
    noNormalDevice: string;
    multipleNormalDevices: string;
  };
  runtime: {
    fileTooLarge: string;
    readVersionTimeout: string;
    revalidateFailedTitle: string;
    revalidateFailedInRecovery: string;
    revalidateFailedBefore: string;
    manualRecoveryHint: string;
  };
  scanScreen: {
    permissionTitle: string;
    permissionBodyAndroid: string;
    permissionBodyIos: string;
    openSettings: string;
    retryPermission: string;
    btOffTitle: string;
    btOffBody: string;
    openBtSettings: string;
    btUnsupported: string;
    sysConnectedWarning: (names: string) => string;
    devicesTitle: string;
    scanningBadge: string;
    waitingBadge: string;
    scanningEmpty: string;
    waitingEmpty: string;
    recoveryTitle: string;
    recoveryBadge: string;
    recoveryBody: string;
    scanError: (msg: string) => string;
    troubleshootTitle: string;
    troubleshootSteps: readonly [string, string, string];
    rescan: string;
    signalStrong: string;
    signalGood: string;
    signalFair: string;
    signalWeak: string;
  };
  deviceScreen: {
    modeNormal: string;
    modeRecovery: string;
    recoveryNotice: string;
    readingInfo: string;
    fwLabel: string;
    hwLabel: string;
    batteryLabel: string;
    batteryUnreadable: string;
    disconnectedNote: string;
    readFailed: (msg: string) => string;
    readFailedHint: string;
    reread: string;
    packageTitle: string;
    sourceBundled: string;
    sourceCustom: string;
    validatingPackage: string;
    upgradePreviewLabel: string;
    sourceLabel: string;
    fileLabel: string;
    versionLabel: string;
    unknownVersionValue: string;
    targetHwLabel: string;
    shaLabel: string;
    packageOk: (isBundled: boolean) => string;
    readBundledError: (msg: string) => string;
    readFileError: (msg: string) => string;
    pickLocalZip: string;
    useBundled: string;
    checklistTitle: string;
    gateTitle: string;
    gateAllOk: string;
    confirmReflashButton: string;
    startUpdate: string;
    backToScan: string;
    startAlertTitle: string;
    startAlertIntro: (fileName: string, version: string, deviceName: string) => string;
    startAlertFooter: string;
    startAlertConfirm: string;
    reflashAlertTitle: string;
    reflashAlertBody: string;
    reflashAlertConfirm: string;
  };
  upgradeScreen: {
    stages: {
      preparing: string;
      connecting: string;
      starting: string;
      enablingDfuMode: string;
      uploading: string;
      validating: string;
      disconnecting: string;
      completed: string;
      aborted: string;
      searchingRecovery: string;
    };
    milestones: {
      connect: string;
      bootloader: string;
      upload: string;
      verify: string;
    };
    title: (name: string) => string;
    avgSpeed: (kbPerSec: string) => string;
    retryBanner: (n: number, max: number) => string;
    keepAwakeNotice: string;
    cancelButton: string;
    abortAlertTitle: string;
    abortAlertBody: string;
    abortAlertContinue: string;
    abortAlertConfirm: string;
    unexpectedTitle: string;
    unexpectedMessage: (msg: string) => string;
  };
  resultScreen: {
    scanRecoveryButton: string;
    backAndRetryButton: string;
    backHomeButton: string;
    backToScanButton: string;
    abortedTitle: string;
    checkingTitle: string;
    checkingBody: (pkgVersion: string) => string;
    nameLabel: string;
    idLabel: string;
    fwLabel: string;
    hwLabel: string;
    confirmIdentityButton: string;
    reconnectTip: string;
    recheckButton: string;
  };
}

export const MESSAGES: Record<Locale, MessageCatalog> = {
  en: {
    common: {
      appName: 'OrangeLink Updater',
      unknown: 'Unknown',
      back: 'Back',
      cancel: 'Cancel',
      retry: 'Retry',
      ok: 'OK',
    },
    steps: {
      titles: {
        scan: 'Select Device',
        device: 'Prepare Update',
        upgrade: 'Updating Firmware',
        result: 'Verification',
      },
      short: {
        scan: 'Scan',
        device: 'Prepare',
        upgrade: 'Update',
        result: 'Verify',
      },
    },
    packageIssues: {
      ZIP_INVALID: 'The selected file is not a valid DFU zip package.',
      ZIP_DUPLICATE_ENTRY: 'The zip archive contains duplicate file entries (possible tampering). Refused.',
      INIT_AMBIGUOUS: 'The init packet contains both unsigned and signed commands. Refused.',
      INIT_SIZE_FIELDS_INVALID:
        'The init packet declares SoftDevice/Bootloader sizes, but this tool only allows application firmware.',
      MANIFEST_MISSING: 'The package is missing manifest.json.',
      MANIFEST_INVALID: 'manifest.json is malformed.',
      NOT_APPLICATION_ONLY:
        'The package must contain application firmware only (no SoftDevice or Bootloader).',
      BIN_MISSING: 'The package is missing the firmware binary (.bin).',
      DAT_MISSING: 'The package is missing the init packet (.dat).',
      INIT_MALFORMED: 'The init packet is malformed and cannot be parsed.',
      INIT_NOT_SIGNED: 'The init packet is not signed.',
      SIGNATURE_TYPE_UNSUPPORTED: 'The signature type is not ECDSA-P256-SHA256.',
      OPCODE_NOT_INIT: 'The init packet command type is not INIT.',
      TYPE_NOT_APPLICATION: 'The init packet firmware type is not APPLICATION.',
      HW_VERSION_MISMATCH: (expectedHw) =>
        `The init packet hw_version is not ${expectedHw}, which does not match this bootloader.`,
      SD_REQ_MISSING: (expectedSdReqHex) =>
        `The init packet sd_req does not include ${expectedSdReqHex}, which does not match the device SoftDevice.`,
      APP_SIZE_MISMATCH: 'The firmware size recorded in the init packet does not match the .bin file length.',
      HASH_TYPE_UNSUPPORTED: 'The init packet hash type is not SHA-256.',
      HASH_MISMATCH: 'The firmware SHA-256 does not match the init packet (file may be corrupted or tampered with).',
      SIGNATURE_INVALID: 'Signature verification failed: this package is not signed with the official OrangeLink key.',
      PACKAGE_SHA256_MISMATCH: 'The bundled package SHA-256 does not match the expected pin (file may be corrupted).',
    },
    checklist: {
      rileyLinkDisconnected: 'RileyLink is disconnected in AAPS / Loop / Trio / iAPS',
      noActiveBolus: 'No bolus is currently in progress',
      nearbyAndPhoneCharged: 'Device is within 1 m and phone battery is above 20%',
    },
    gate: {
      noPackage: 'No firmware package selected yet.',
      packageNotVerified: 'The firmware package failed local verification and cannot be flashed.',
      checklistIncomplete: 'Please complete all 3 pre-update confirmations first.',
      recoveryMode:
        'Device is in recovery mode (bootloader). Version and battery cannot be read; the selected package will be flashed directly.',
      recoveryHwMismatch: (pkgHw, requiredHw) =>
        `This package targets hardware ${pkgHw}, but this device requires hardware ${requiredHw}.`,
      deviceInfoMissing: 'Device version and battery have not been read yet. Please reconnect.',
      hwUnsupported: (deviceHw, requiredHw) =>
        `Device hardware is ${deviceHw}. This updater only supports hardware ${requiredHw}.`,
      batteryUnknown: 'Could not read device battery level. Update is blocked for safety.',
      batteryCritical: (battery, threshold) =>
        `Device battery is ${battery}% (<= ${threshold}%). Please charge it before updating.`,
      batteryLow: (battery) =>
        `Device battery is low (${battery}%). Charging is recommended; if continuing, keep the device right next to your phone.`,
      packageHwMismatch: (pkgHw, deviceHw) =>
        `This package targets hardware ${pkgHw}, which does not match device hardware ${deviceHw}.`,
      latestTag: ' (already up to date)',
      sameVersionConfirmed: (fw, latestTag) =>
        `Device is already on ${fw}${latestTag}. Re-flashing the same version as confirmed.`,
      sameVersionNeedsConfirm: (fw, latestTag) =>
        `Device is already on ${fw}${latestTag}. Confirm again if you intend to re-flash.`,
      downgrade: (pkgVersion, deviceFw) =>
        `Package version ${pkgVersion} is older than current firmware ${deviceFw}. This is a downgrade.`,
      unknownVersion:
        'Could not determine the package version from the file name (unknown version). After updating, only device return and hardware 1.1 can be verified.',
    },
    dfuErrors: {
      remoteReasons: {
        12: 'Command not supported by the device',
        13: 'Invalid parameter',
        14: 'Insufficient resources on the device',
        15: 'Init packet rejected (signature verification failed or invalid data)',
        16: 'Signature mismatch',
        17: 'Unsupported firmware type',
        18: 'Operation not permitted',
        20: 'Device operation failed',
        21: 'Extended error returned by the device',
        22: 'Invalid command format',
        23: 'Unknown command',
        24: 'Invalid init packet',
        25: 'Firmware version check failed (fw_version)',
        26: 'Hardware version mismatch (hw_version)',
        27: 'SoftDevice version mismatch (sd_req)',
        28: 'Package signature is missing',
        29: 'Invalid hash type',
        30: 'Firmware hash verification failed',
        31: 'Invalid signature type',
        32: 'Post-write firmware hash verification failed (data may have been corrupted in transit)',
        33: 'Insufficient storage space on the device',
      },
      buttonlessReasons: {
        92: 'Device does not support the bootloader jump command',
        94: 'Device failed to enter bootloader mode',
        95: 'Invalid bootloader advertising name',
        96: 'Device is busy',
        97: 'Device requires bonding',
        310: 'Invalid bootloader advertising name',
      },
      legacyError: (code) => `Legacy DFU error (${code})`,
      genericRemoteError: (code) => `Device error (${code})`,
      genericRemoteHexError: (hexCode) => `Device error (0x${hexCode})`,
      recoveryHint: (timeoutS, advName, altPrefix) =>
        `The device may now be in recovery mode (advertising as ${advName} or ${altPrefix}...). ` +
        `Rescan and select it under "Recovery Devices" to resume. After about ${timeoutS} seconds of inactivity, ` +
        'it automatically reverts to the previous firmware; if no recovery device appears, it is still running the old firmware and you can retry.',
      rejectedTitle: 'Package Rejected by Device',
      rejectedMessage: (reason, timeoutS) =>
        `Reason: ${reason}. Auto-retry is disabled. Verify that this package matches your device. ` +
        `The device will automatically revert to the previous firmware after about ${timeoutS} seconds of inactivity.`,
      packageTitle: 'Package Unusable',
      packageMessage:
        'The DFU library could not read the selected package file. Please choose another package. The device was not modified.',
      buttonlessTitle: 'Could Not Enter Bootloader',
      buttonlessMessage: (reason) =>
        `The device did not enter update mode (${reason}). It is still running the old firmware, so you can safely retry.`,
      btOffInterruptedTitle: 'Bluetooth Off — Transfer Interrupted',
      interruptedTitle: 'Transfer Interrupted',
      btOffPrefix: 'Phone Bluetooth is turned off. Please turn Bluetooth back on immediately. ',
      beforeBootloaderTitle: 'Update Did Not Start',
      btOffBeforePrefix: 'Phone Bluetooth is turned off. Please turn Bluetooth on first. ',
      connectFailedPrefix: 'Failed to connect to the device. ',
      beforeBootloaderSuffix:
        'The device is still running the old firmware and you can retry. Make sure AAPS / Loop / Trio / iAPS is disconnected and the device is close to your phone.',
      abortInBootloader: (hint) => `Cancelled. ${hint}`,
      abortBeforeBootloader: 'Cancelled. The device is still running the old firmware.',
    },
    postCheck: {
      unverifiedTitle: 'Transfer Complete, Not Verified',
      unverifiedDetail:
        'Could not reconnect to read back the firmware version. The device may still be rebooting or connected to AAPS / Loop. Tap "Re-verify" shortly — do not assume success yet.',
      mismatchTitle: 'Verification Failed',
      hwMismatchDetail: (readHw, requiredHw, readFw) =>
        `Read hardware version ${readHw}, expected ${requiredHw} (firmware ${readFw}).`,
      fwMismatchDetail: (readFw, pkgVersion) =>
        `Device reports firmware ${readFw}, which does not match package version ${pkgVersion}.`,
      needsConfirmationTitle: 'Confirm Updated Device',
      needsConfirmationDetail: (readFw, readHw) =>
        `Found 1 nearby OrangeLink (FW ${readFw}, HW ${readHw}), but could not automatically confirm it is the device you just updated. Please verify the name and confirm.`,
      onlineUnknownVersionTitle: 'Device Is Back Online',
      onlineUnknownVersionDetail: (readFw, readHw) =>
        `Current firmware is ${readFw} on hardware ${readHw}. Because the package version is unknown, an exact version match could not be checked.`,
      successTitle: 'Update Successful',
      successDetail: (readFw, readHw) => `Confirmed firmware ${readFw} on hardware ${readHw}.`,
    },
    deviceMatch: {
      targetNotFound: (id) =>
        `Did not find the updated device (${id}). It may still be rebooting or already reconnected to AAPS / Loop.`,
      cannotDeriveAppMac: 'Could not derive the normal-mode address from the recovery device address.',
      noNormalDevice:
        'No normal-mode OrangeLink was found. It may still be rebooting or already connected to another app.',
      multipleNormalDevices:
        'Multiple OrangeLink devices are nearby, so the updated device cannot be identified automatically. Keep only the updated device powered on and tap Re-verify.',
    },
    runtime: {
      fileTooLarge: 'File is too large to be an OrangeLink firmware package.',
      readVersionTimeout: 'Timed out while reading firmware version.',
      revalidateFailedTitle: 'Package Verification Failed',
      revalidateFailedInRecovery:
        'Re-verifying the firmware package before starting failed (file may have changed or become corrupted). Stopped. ' +
        'The device may be in recovery mode — choose a valid package and resume from the Scan screen. After about 120 seconds of inactivity, it reverts to the old firmware.',
      revalidateFailedBefore:
        'Re-verifying the firmware package before starting failed (file may have changed or become corrupted). Stopped. The device was not modified.',
      manualRecoveryHint:
        ' (Could not automatically find this device in recovery mode. Select it manually under "Recovery Devices" on the Scan screen to resume.)',
    },
    scanScreen: {
      permissionTitle: 'Bluetooth Permission Required',
      permissionBodyAndroid:
        'Please allow "Nearby devices" (Bluetooth) permission in system settings so this app can scan for your OrangeLink.',
      permissionBodyIos: 'Please allow Bluetooth access in Settings > Privacy & Security > Bluetooth.',
      openSettings: 'Open Settings',
      retryPermission: 'I Enabled It — Retry',
      btOffTitle: 'Bluetooth Is Turned Off',
      btOffBody: 'Turn on Bluetooth on your phone to scan for OrangeLink devices.',
      openBtSettings: 'Open Bluetooth Settings',
      btUnsupported: 'This device does not support Bluetooth Low Energy (BLE).',
      sysConnectedWarning: (names) =>
        `Another app on this phone is already connected to ${names}. OrangeLink allows only 1 Bluetooth connection at a time — disconnect RileyLink in Loop / Trio / iAPS first, then tap "Rescan".`,
      devicesTitle: 'OrangeLink Devices',
      scanningBadge: 'Scanning',
      waitingBadge: 'Waiting',
      scanningEmpty: 'Searching for nearby OrangeLink devices…',
      waitingEmpty: 'Waiting for Bluetooth to become ready…',
      recoveryTitle: 'Recovery Devices',
      recoveryBadge: 'Bootloader',
      recoveryBody:
        'These devices are waiting in update mode (bootloader). Select one to resume flashing. After about 120 seconds of inactivity, they automatically revert to the previous firmware.',
      scanError: (msg) => `Scan error: ${msg}`,
      troubleshootTitle: 'Device not showing up?',
      troubleshootSteps: [
        'OrangeLink only accepts 1 Bluetooth connection at a time. Disconnect RileyLink in AAPS / Loop / Trio / iAPS first.',
        'Move the device within 1 m (3 ft) of your phone and confirm its battery has power.',
        'Tap "Rescan" below to refresh the nearby device list.',
      ],
      rescan: 'Rescan',
      signalStrong: 'Strong',
      signalGood: 'Good',
      signalFair: 'Fair',
      signalWeak: 'Weak',
    },
    deviceScreen: {
      modeNormal: 'Normal',
      modeRecovery: 'Recovery',
      recoveryNotice:
        'Recovery mode (bootloader): version and battery cannot be read. The selected package will be flashed directly. After about 120 seconds of inactivity, the device automatically reverts to the old firmware.',
      readingInfo: 'Connecting to read version and battery…',
      fwLabel: 'Firmware',
      hwLabel: 'Hardware',
      batteryLabel: 'Battery',
      batteryUnreadable: 'Unreadable',
      disconnectedNote: 'Read complete — Bluetooth disconnected cleanly.',
      readFailed: (msg) => `Read failed: ${msg}`,
      readFailedHint: 'Make sure AAPS / Loop / Trio / iAPS is not connected and keep the device close to your phone.',
      reread: 'Read Again',
      packageTitle: 'Firmware Package',
      sourceBundled: 'Bundled',
      sourceCustom: 'Local file',
      validatingPackage: 'Verifying firmware package…',
      upgradePreviewLabel: 'Planned Change',
      sourceLabel: 'Source',
      fileLabel: 'File',
      versionLabel: 'Version',
      unknownVersionValue: 'Unknown',
      targetHwLabel: 'Target HW',
      shaLabel: 'SHA-256',
      packageOk: (isBundled) =>
        'Local verification passed: application-only, hw_version=52, sd_req includes 0xB8, size & SHA-256 match, valid signature' +
        (isBundled ? ', and archive SHA-256 matches the bundled pin.' : '.'),
      readBundledError: (msg) => `Failed to load bundled package: ${msg}`,
      readFileError: (msg) => `Failed to read file: ${msg}`,
      pickLocalZip: 'Choose Local .zip (Advanced)',
      useBundled: 'Use Bundled Firmware',
      checklistTitle: 'Pre-Update Checklist',
      gateTitle: 'Pre-Flight Check',
      gateAllOk: 'All checks passed — ready to update.',
      confirmReflashButton: 'Confirm Re-flash Same Version',
      startUpdate: 'Start Update',
      backToScan: 'Back to Scan',
      startAlertTitle: 'Start Firmware Update?',
      startAlertIntro: (fileName, version, deviceName) =>
        `This will flash ${fileName} (${version}) to "${deviceName}".`,
      startAlertFooter: 'Keep this screen open and the device close to your phone during the update.',
      startAlertConfirm: 'Start Update',
      reflashAlertTitle: 'Re-flash Same Version?',
      reflashAlertBody: 'This device is already running this version. Re-flashing is usually unnecessary. Continue?',
      reflashAlertConfirm: 'Confirm Re-flash',
    },
    upgradeScreen: {
      stages: {
        preparing: 'Preparing update…',
        connecting: 'Connecting to device',
        starting: 'Starting DFU session',
        enablingDfuMode: 'Entering bootloader mode',
        uploading: 'Transferring firmware',
        validating: 'Validating firmware',
        disconnecting: 'Disconnecting — device is rebooting',
        completed: 'Transfer complete',
        aborted: 'Cancelled',
        searchingRecovery: 'Searching for recovery device…',
      },
      milestones: {
        connect: 'Connect',
        bootloader: 'Bootloader',
        upload: 'Upload',
        verify: 'Verify',
      },
      title: (name) => `Updating ${name}`,
      avgSpeed: (kbPerSec) => `Avg ${kbPerSec} KB/s`,
      retryBanner: (n, max) => `Transfer interrupted — retrying automatically (${n}/${max})`,
      keepAwakeNotice:
        'Keep this screen open and the device nearby. Your screen stays awake; iOS continues in the background, and Android shows progress in the notification shade.',
      cancelButton: 'Cancel Update',
      abortAlertTitle: 'Cancel Update?',
      abortAlertBody:
        'If the transfer has started, the device will stay in recovery mode so you can rescan and resume. After about 120 seconds of inactivity, it automatically reverts to the previous firmware.',
      abortAlertContinue: 'Keep Updating',
      abortAlertConfirm: 'Cancel Update',
      unexpectedTitle: 'Unexpected Update Error',
      unexpectedMessage: (msg) =>
        `Internal error: ${msg}. The device may be in recovery mode — rescan to check. ` +
        'If no recovery device appears, it is still running the old firmware. After about 120 seconds of inactivity, it automatically reverts to the old firmware.',
    },
    resultScreen: {
      scanRecoveryButton: 'Scan Recovery Devices',
      backAndRetryButton: 'Back & Retry',
      backHomeButton: 'Back to Home',
      backToScanButton: 'Back to Scan',
      abortedTitle: 'Update Cancelled',
      checkingTitle: 'Transfer Complete — Verifying…',
      checkingBody: (pkgVersion) =>
        `Rescanning and reconnecting to verify firmware version (package: ${pkgVersion}).`,
      nameLabel: 'Name',
      idLabel: 'ID',
      fwLabel: 'Firmware',
      hwLabel: 'Hardware',
      confirmIdentityButton: 'Confirm This Is the Updated Device',
      reconnectTip:
        'You can now reconnect RileyLink in AAPS / Loop / Trio / iAPS — no re-pairing needed.',
      recheckButton: 'Re-verify',
    },
  },
  zh: {
    common: {
      appName: 'OrangeLink 升级助手',
      unknown: '未知',
      back: '返回',
      cancel: '取消',
      retry: '重试',
      ok: '确定',
    },
    steps: {
      titles: {
        scan: '选择设备',
        device: '升级准备',
        upgrade: '正在升级',
        result: '复核结果',
      },
      short: {
        scan: '扫描',
        device: '准备',
        upgrade: '升级',
        result: '复核',
      },
    },
    packageIssues: {
      ZIP_INVALID: '文件不是有效的 zip 升级包',
      ZIP_DUPLICATE_ENTRY: 'zip 中有重名文件（可能被篡改），拒绝使用',
      INIT_AMBIGUOUS: 'init 包同时包含未签名和已签名的命令，拒绝使用',
      INIT_SIZE_FIELDS_INVALID: 'init 包声明了 SoftDevice/Bootloader 大小，但本工具只允许应用固件',
      MANIFEST_MISSING: '升级包缺少 manifest.json',
      MANIFEST_INVALID: 'manifest.json 格式错误',
      NOT_APPLICATION_ONLY: '升级包必须只包含应用固件（application），不能包含 SoftDevice 或 Bootloader',
      BIN_MISSING: '升级包缺少固件文件（.bin）',
      DAT_MISSING: '升级包缺少 init 包（.dat）',
      INIT_MALFORMED: 'init 包格式错误，无法解析',
      INIT_NOT_SIGNED: 'init 包没有签名',
      SIGNATURE_TYPE_UNSUPPORTED: '签名类型不是 ECDSA-P256-SHA256',
      OPCODE_NOT_INIT: 'init 包的命令类型不是 INIT',
      TYPE_NOT_APPLICATION: 'init 包的固件类型不是 APPLICATION',
      HW_VERSION_MISMATCH: (expectedHw) =>
        `init 包的 hw_version 不是 ${expectedHw}，与设备 bootloader 不匹配`,
      SD_REQ_MISSING: (expectedSdReqHex) =>
        `init 包的 sd_req 不含 ${expectedSdReqHex}，与设备 SoftDevice 不匹配`,
      APP_SIZE_MISMATCH: 'init 包记录的固件大小与 .bin 文件长度不一致',
      HASH_TYPE_UNSUPPORTED: 'init 包的哈希类型不是 SHA-256',
      HASH_MISMATCH: '固件文件的 SHA-256 与 init 包记录的不一致（文件可能被篡改或损坏）',
      SIGNATURE_INVALID: '签名校验失败：该升级包不是用 OrangeLink 官方密钥签名的',
      PACKAGE_SHA256_MISMATCH: '内置升级包的 SHA-256 与预期不一致（文件可能损坏）',
    },
    checklist: {
      rileyLinkDisconnected: '已在 AAPS / Loop / Trio / iAPS 中断开 RileyLink',
      noActiveBolus: '当前没有进行中的大剂量',
      nearbyAndPhoneCharged: '设备在手机 1 米内，且手机电量 > 20%',
    },
    gate: {
      noPackage: '尚未选择升级包',
      packageNotVerified: '升级包未通过本地校验，不能升级',
      checklistIncomplete: '请先完成升级前的 3 项确认',
      recoveryMode: '设备处于“待恢复”（bootloader）状态，无法读取版本和电量，将直接刷写所选升级包',
      recoveryHwMismatch: (pkgHw, requiredHw) =>
        `升级包适用于硬件 ${pkgHw}，本设备需要硬件 ${requiredHw} 的升级包`,
      deviceInfoMissing: '尚未读取到设备版本和电量，请重新连接设备',
      hwUnsupported: (deviceHw, requiredHw) =>
        `设备硬件版本为 ${deviceHw}，本工具只支持硬件 ${requiredHw}`,
      batteryUnknown: '无法读取设备电量，为安全起见不允许升级',
      batteryCritical: (battery, threshold) =>
        `设备电量 ${battery}%（≤ ${threshold}%），请先充电再升级`,
      batteryLow: (battery) =>
        `设备电量 ${battery}%，偏低；建议充电后再升级，继续时请让设备紧靠手机`,
      packageHwMismatch: (pkgHw, deviceHw) =>
        `升级包适用于硬件 ${pkgHw}，与设备硬件 ${deviceHw} 不一致`,
      latestTag: '（已是最新）',
      sameVersionConfirmed: (fw, latestTag) => `设备已是 ${fw}${latestTag}，将按你的确认重刷相同版本`,
      sameVersionNeedsConfirm: (fw, latestTag) => `设备已是 ${fw}${latestTag}，如需重刷请再次确认`,
      downgrade: (pkgVersion, deviceFw) => `升级包版本 ${pkgVersion} 低于设备当前版本 ${deviceFw}，这是降级操作`,
      unknownVersion:
        '无法从文件名识别升级包版本（未知版本）；升级后只能确认设备重新上线且硬件仍为 1.1，无法比对版本',
    },
    dfuErrors: {
      remoteReasons: {
        12: '设备不支持该命令',
        13: '参数无效',
        14: '设备资源不足',
        15: 'init 包被拒绝（签名校验失败或数据无效）',
        16: '签名不匹配',
        17: '不支持的固件类型',
        18: '操作不被允许',
        20: '设备端操作失败',
        21: '设备返回扩展错误',
        22: '命令格式错误',
        23: '未知命令',
        24: 'init 包无效',
        25: '固件版本校验失败（fw_version）',
        26: '硬件版本不匹配（hw_version）',
        27: 'SoftDevice 版本不匹配（sd_req）',
        28: '升级包缺少签名',
        29: '哈希类型错误',
        30: '固件哈希校验失败',
        31: '签名类型错误',
        32: '固件写入后的哈希校验失败（数据可能在传输中损坏）',
        33: '设备存储空间不足',
      },
      buttonlessReasons: {
        92: '设备不支持进入升级模式的命令',
        94: '设备进入升级模式失败',
        95: '升级模式广播名无效',
        96: '设备忙',
        97: '设备要求绑定',
        310: '升级模式广播名无效',
      },
      legacyError: (code) => `设备返回 Legacy DFU 错误（${code}）`,
      genericRemoteError: (code) => `设备返回错误（${code}）`,
      genericRemoteHexError: (hexCode) => `设备返回错误（0x${hexCode}）`,
      recoveryHint: (timeoutS, advName, altPrefix) =>
        `设备现在可能处于“待恢复”状态（广播名 ${advName} 或 ${altPrefix}…）。` +
        `请重新扫描，在“待恢复”列表中选中它继续刷写。约 ${timeoutS} 秒无操作后设备会自动回到旧固件；` +
        '如果扫描不到待恢复设备，说明设备仍在运行旧固件，可以直接重试。',
      rejectedTitle: '设备拒绝了该升级包',
      rejectedMessage: (reason, timeoutS) =>
        `原因：${reason}。不会自动重试，请确认升级包是否适用于本设备。` +
        `设备会在约 ${timeoutS} 秒无操作后自动回到旧固件。`,
      packageTitle: '升级包无法使用',
      packageMessage: '升级库无法读取所选升级包文件，请重新选择升级包。设备未被改动。',
      buttonlessTitle: '未能进入升级模式',
      buttonlessMessage: (reason) => `设备没有进入升级模式（${reason}），仍在运行旧固件，可以直接重试。`,
      btOffInterruptedTitle: '蓝牙已关闭，传输中断',
      interruptedTitle: '传输中断',
      btOffPrefix: '手机蓝牙已关闭，请立即打开蓝牙。',
      beforeBootloaderTitle: '升级未开始',
      btOffBeforePrefix: '手机蓝牙已关闭，请先打开蓝牙。',
      connectFailedPrefix: '连接设备失败。',
      beforeBootloaderSuffix:
        '设备仍在运行旧固件，可以直接重试；请确认 AAPS / Loop 等 App 没有连着设备，且设备靠近手机。',
      abortInBootloader: (hint) => `已取消。${hint}`,
      abortBeforeBootloader: '已取消，设备仍在运行旧固件。',
    },
    postCheck: {
      unverifiedTitle: '传输已完成，未能复核',
      unverifiedDetail:
        '没能重新连上设备读取版本。设备可能仍在重启，或正被 AAPS / Loop 等 App 连接。请稍后点“重新复核”，不要据此认为升级已成功。',
      mismatchTitle: '复核未通过',
      hwMismatchDetail: (readHw, requiredHw, readFw) =>
        `读到的硬件版本为 ${readHw}，不是 ${requiredHw}（固件 ${readFw}）`,
      fwMismatchDetail: (readFw, pkgVersion) =>
        `设备当前固件为 ${readFw}，与升级包版本 ${pkgVersion} 不一致`,
      needsConfirmationTitle: '请确认这是刚升级的设备',
      needsConfirmationDetail: (readFw, readHw) =>
        `附近只找到 1 台 OrangeLink（固件 ${readFw}，硬件 ${readHw}），但无法自动确认它就是刚升级的那台。请核对名称后确认。`,
      onlineUnknownVersionTitle: '设备已重新上线',
      onlineUnknownVersionDetail: (readFw, readHw) =>
        `当前固件 ${readFw}，硬件 ${readHw}。升级包版本未知，无法比对版本是否一致。`,
      successTitle: '升级成功',
      successDetail: (readFw, readHw) => `设备固件已是 ${readFw}，硬件 ${readHw}`,
    },
    deviceMatch: {
      targetNotFound: (id) =>
        `没有扫描到刚升级的设备（${id}）。它可能仍在重启，或已被 AAPS / Loop 等 App 连接。`,
      cannotDeriveAppMac: '无法从待恢复设备地址推算出正常模式地址。',
      noNormalDevice: '没有扫描到正常模式的 OrangeLink。它可能仍在重启，或已被其他 App 连接。',
      multipleNormalDevices: '附近有多台 OrangeLink，无法确定哪一台是刚升级的设备。请只保留这一台后重新复核。',
    },
    runtime: {
      fileTooLarge: '文件过大，不是 OrangeLink 升级包',
      readVersionTimeout: '读取版本超时',
      revalidateFailedTitle: '升级包校验失败',
      revalidateFailedInRecovery:
        '开始传输前重新校验升级包未通过（文件可能被修改或损坏），已停止。' +
        '设备可能处于“待恢复”状态，请重新选择升级包后从扫描页继续；约 120 秒无操作会自动回到旧固件。',
      revalidateFailedBefore:
        '开始传输前重新校验升级包未通过（文件可能被修改或损坏），已停止。设备未被改动。',
      manualRecoveryHint: '（未能自动找到这台设备的待恢复广播，请在扫描页的“待恢复”列表中手动选择继续。）',
    },
    scanScreen: {
      permissionTitle: '需要蓝牙权限',
      permissionBodyAndroid: '请在系统设置中允许本应用使用“附近设备”（蓝牙）权限，否则无法扫描 OrangeLink。',
      permissionBodyIos: '请在“设置 > 隐私与安全性 > 蓝牙”中允许本应用使用蓝牙。',
      openSettings: '去系统设置',
      retryPermission: '我已开启，重试',
      btOffTitle: '蓝牙已关闭',
      btOffBody: '请打开手机蓝牙后再扫描。',
      openBtSettings: '打开蓝牙设置',
      btUnsupported: '此设备不支持低功耗蓝牙（BLE）。',
      sysConnectedWarning: (names) =>
        `检测到本机已有其他 App 连接着 ${names}。OrangeLink 同时只允许 1 个蓝牙连接，请先在 Loop / Trio / iAPS 中断开 RileyLink，然后点“重新扫描”。`,
      devicesTitle: 'OrangeLink 设备',
      scanningBadge: '扫描中',
      waitingBadge: '等待就绪',
      scanningEmpty: '正在搜索附近的 OrangeLink…',
      waitingEmpty: '等待蓝牙就绪…',
      recoveryTitle: '待恢复设备',
      recoveryBadge: 'Bootloader',
      recoveryBody: '这些设备停在升级模式（bootloader），选中后可继续刷写。约 120 秒无操作会自动回到旧固件。',
      scanError: (msg) => `扫描出错：${msg}`,
      troubleshootTitle: '扫不到设备？',
      troubleshootSteps: [
        'OrangeLink 同时只允许 1 个蓝牙连接，请先在 AAPS / Loop / Trio / iAPS 中断开 RileyLink。',
        '让设备靠近手机（1 米内），并确认设备仍有电量。',
        '点击下方“重新扫描”刷新附近设备列表。',
      ],
      rescan: '重新扫描',
      signalStrong: '信号极好',
      signalGood: '信号良好',
      signalFair: '信号一般',
      signalWeak: '信号较弱',
    },
    deviceScreen: {
      modeNormal: '正常模式',
      modeRecovery: '待恢复',
      recoveryNotice:
        '待恢复设备（bootloader）：无法读取版本和电量，将直接刷写所选升级包。约 120 秒无操作后设备会自动回到旧固件。',
      readingInfo: '正在连接并读取版本和电量…',
      fwLabel: '固件版本',
      hwLabel: '硬件版本',
      batteryLabel: '电量',
      batteryUnreadable: '无法读取',
      disconnectedNote: '已读取完毕并断开蓝牙连接。',
      readFailed: (msg) => `读取失败：${msg}`,
      readFailedHint: '请确认 AAPS / Loop / Trio / iAPS 没有连着设备，且设备在手机旁边。',
      reread: '重新读取',
      packageTitle: '升级包',
      sourceBundled: '内置',
      sourceCustom: '本地文件',
      validatingPackage: '正在校验升级包…',
      upgradePreviewLabel: '版本变化',
      sourceLabel: '来源',
      fileLabel: '文件',
      versionLabel: '版本',
      unknownVersionValue: '未知版本',
      targetHwLabel: '适用硬件',
      shaLabel: 'SHA-256',
      packageOk: (isBundled) =>
        '本地校验通过：仅含应用固件、hw_version=52、sd_req 含 0xB8、大小与 SHA-256 一致、签名有效' +
        (isBundled ? '、文件 SHA-256 与内置记录一致' : '') +
        '。',
      readBundledError: (msg) => `读取内置升级包失败：${msg}`,
      readFileError: (msg) => `读取文件失败：${msg}`,
      pickLocalZip: '选择本地 zip（高级）',
      useBundled: '改用内置固件',
      checklistTitle: '升级前确认',
      gateTitle: '检查结果',
      gateAllOk: '全部检查通过，可以开始升级。',
      confirmReflashButton: '我确认要重刷相同版本',
      startUpdate: '开始升级',
      backToScan: '返回扫描',
      startAlertTitle: '开始升级？',
      startAlertIntro: (fileName, version, deviceName) => `将把 ${fileName}（${version}）刷入“${deviceName}”。`,
      startAlertFooter: '升级过程中请保持本页面打开、设备靠近手机。',
      startAlertConfirm: '开始升级',
      reflashAlertTitle: '重刷相同版本？',
      reflashAlertBody: '设备已经是这个版本。一般不需要重刷，确定要继续吗？',
      reflashAlertConfirm: '确定重刷',
    },
    upgradeScreen: {
      stages: {
        preparing: '准备中…',
        connecting: '正在连接设备',
        starting: '正在启动升级',
        enablingDfuMode: '正在进入升级模式',
        uploading: '正在传输固件',
        validating: '正在校验固件',
        disconnecting: '正在断开，设备将重启',
        completed: '传输完成',
        aborted: '已取消',
        searchingRecovery: '正在寻找待恢复设备…',
      },
      milestones: {
        connect: '连接',
        bootloader: '引导',
        upload: '传输',
        verify: '校验',
      },
      title: (name) => `正在升级 ${name}`,
      avgSpeed: (kbPerSec) => `平均速度 ${kbPerSec} KB/s`,
      retryBanner: (n, max) => `传输中断，正在自动重试（第 ${n}/${max} 次）`,
      keepAwakeNotice:
        '请保持本页面打开、设备靠近手机。屏幕会保持常亮；切到后台时 iOS 会继续传输，Android 会在通知栏显示进度。',
      cancelButton: '取消升级',
      abortAlertTitle: '取消升级？',
      abortAlertBody:
        '如果已经开始传输，设备会停在“待恢复”状态，可以稍后重新扫描继续；约 120 秒无操作会自动回到旧固件。',
      abortAlertContinue: '继续升级',
      abortAlertConfirm: '取消升级',
      unexpectedTitle: '升级过程出现异常',
      unexpectedMessage: (msg) =>
        `内部错误：${msg}。设备可能处于“待恢复”状态，请重新扫描；` +
        '若扫描不到待恢复设备，说明仍在运行旧固件。约 120 秒无操作后设备会自动回到旧固件。',
    },
    resultScreen: {
      scanRecoveryButton: '重新扫描待恢复设备',
      backAndRetryButton: '返回重试',
      backHomeButton: '返回首页',
      backToScanButton: '返回扫描',
      abortedTitle: '升级已取消',
      checkingTitle: '传输完成，正在复核…',
      checkingBody: (pkgVersion) => `正在重新扫描并连接设备，读取固件版本（升级包版本：${pkgVersion}）。`,
      nameLabel: '名称',
      idLabel: 'ID',
      fwLabel: '固件版本',
      hwLabel: '硬件版本',
      confirmIdentityButton: '确认这就是刚升级的设备',
      reconnectTip: '现在可以回到 AAPS / Loop / Trio / iAPS 重新连接 RileyLink，无需重新配对。',
      recheckButton: '重新复核',
    },
  },
};

export function getMessages(locale: Locale = currentLocale): MessageCatalog {
  return MESSAGES[locale];
}
