# Orangelink-Firmware

Firmware and cross-platform BLE DFU updater for **OrangeLink Pro** (`BOARD_XH_5102`: nRF52810 + SoftDevice S112 v6.1.1 + dual RFM69 transceivers for 433 / 868 / 916 MHz).

## Latest Release: FW 3.5 (HW 1.1)

Download the signed DFU package from [Releases](https://github.com/birdfly/Orangelink-Firmware/releases/latest):

- **Package**: `orangePro_dfu_sw3.5_hw1.1.zip` (`27,974 B`, `hw_version=52`, `sd_req=0xB8`, `app_version=0xFF`)
- **Package SHA-256**: `bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55`
- **`app.bin` SHA-256**: `443828873a39992b5249573fe434199bfa0e86ccb175c35f81339890daf18066`

### Key Improvements over Stock sw3.2 / sw3.3

- **Issue #3 (stalled command queue / timer freeze)**: Moved `CMD_UPDATE_REG` into the thread-mode command loop, serialized all RFM69 SPI access, added bounded timeouts for `MODEREADY`, RSSI, `PacketSent`, and FIFO waits, replaced TIMER1 with monotonic 64-bit RTC1 timing, and enforced safe watchdog feeding.
- **Issue #2 & protocol hardening**: Added 4b6b odd-byte `0x05` tail padding, preserved valid trailing `CRC8 == 0x00`, added `nrf_ble_qwr` `BUF_NOAUTH` GATT Long Write support (up to 244 B Data / 30 B Custom Name), validated command lengths and TX duration budgets (30 s ceiling), and returned standard RFSpy `0xCC` (`zeroData`) on RF hardware errors.
- **Production `sw3.3` parity**: `MTU=247`, Omnipod 433 MHz `-3000 Hz` offset, 433 MHz `REG_TESTLNA=0x2D` (+3 dB sensitivity), 26 B NUS status notifications, unified PWM0 motor/buzzer arbitration, and symmetric `MDMCFG4` (`0x59` / `0x99` / `0xCA`) band switching preserving custom in-band frequencies.
- **RFM69 `PAYLOADREADY` tail-byte drain (FW 3.5)**: Fixed a fixed-length mode race where `PAYLOADREADY` asserted microseconds before `FIFONOTEMPTY` latched the final byte (107th byte on Minimed 722 / 80th byte on Omnipod), and skipped glitch stripping on odd-length 4b6b packets (`len % 3 == 2`).
- **Power & BLE/Sub-1GHz reliability**: Enabled SoftDevice DC/DC, added 2 ms SPIM0-off idle RX sleep (`~4 mA` saved and lower SPI EMI), forced the inactive RFM69 chip into `SLEEP`, extended the idle WDT wake timer to `15 s`, raised advertising TX power to `+4 dBm`, and relaxed PPCP to `30–100 ms` without disconnecting on parameter reject.
- **Pure-OTA safety**: Added a 3-strike `.noinit` early-boot DFU rescue guard at `0x20005FF0` (above the bootloader zero-init range), zero-stack Fault reset handlers, and kept `--app-version 0xFF` so bidirectional OTA upgrade/rollback with `sw3.3` and `sw3.4` remains supported.

### Compatibility

Fully compatible with **Loop**, **Trio**, **iAPS**, and **AAPS** — **no app-side changes required**.

### Field Validation

Verified over 41+ hours of real-world Minimed 722 WW (`868.5 MHz`) closed-loop operation with Trio:
- `106-byte` truncated receive frames: **33 → 0** (eliminated)
- RF hardware errors (`0xCC`) / parameter errors (`0x11`): **0 / 0**
- Effective RF packet delivery (healthy battery, 24 h): **> 99.95%** (`277/277` status, `258/258` battery/time/reservoir, `128/128` temp basal reads)
- Continuous single BLE connection (healthy battery): **> 17 hours** with zero disconnects or resets

*Note: Omnipod 433 MHz and AAPS on-hardware field logs have not yet been collected.*

## OTA Upgrade & Rollback

1. Disconnect the OrangeLink Pro in Trio / Loop / iAPS / AAPS.
2. Flash `orangePro_dfu_sw3.5_hw1.1.zip` using:
   - **iOS TestFlight updater (`OrangeLink 升级助手`)**: https://testflight.apple.com/join/7Tz7FyzE (bundles verified FW 3.5; source in [`updater-app/`](./updater-app/))
   - Or **nRF Connect for Mobile** (DFU tab) with the release zip.
3. Because packages are signed with `--app-version 0xFF`, you can OTA roll back to `sw3.3` or `sw3.4` at any time without SWD.

## Building & Testing

Requires an ARM Cortex-M4 Clang/LLD toolchain (defaults to Android NDK LLVM if installed under `~/Library/Android/sdk/ndk/`, override with `TOOLCHAIN=...`):

```bash
# Build firmware (outputs subg_to_ble/build/app.bin and app.hex)
make -C subg_to_ble clean all

# Static worst-case stack depth estimate
make -C subg_to_ble stack-depth

# Run ASan/UBSan host regression suite (includes fail-before check vs 16f1f27)
make -C tests check

# Run updater-app unit tests and TypeScript check
cd updater-app && npm install && npx jest && npx tsc --noEmit
```

Private signing keys (`*.pem`) are never committed to this repository. See [`updater-app/README.md`](./updater-app/README.md) for mobile updater build instructions and [`subg_to_ble/tools/make_dfu_zip.py`](./subg_to_ble/tools/make_dfu_zip.py) for signing/verification.
