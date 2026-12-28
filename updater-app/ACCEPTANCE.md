# OrangeLink 升级助手 — 验收卡（L2，已冻结 2026-12-22）

> 冻结后的预期值只来自本卡、Nordic DFU 协议/`dfu-cc.proto`、固件源码与真实固件包；
> 不得从新写的实现代码反推测试期望，不得为让测试变绿而放宽断言。

## 范围
- iOS + Android 共用一套代码（React Native / Expo，CNG），只做固件升级：扫描 → 读版本/电量 → 校验 → 升级 → 复核。
- 底层传输只用 Nordic 官方 DFU 库（iOS `NordicDFU`，Android `no.nordicsemi.android:dfu`），不自研 DFU 协议。
- 内置已签名 `orangePro_dfu_sw3.5_hw1.1.zip`（SHA-256 `bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55`），另有"选择本地 zip"高级入口。
- 分发：Android APK；iOS 走 TestFlight / App Store（需用户自己的开发者账号签名）。

## 已核实的设备事实（来源）
| 事实 | 来源 |
|---|---|
| 正常模式广播 IPS 服务 `0235733B-99C5-4197-B856-69219C2A3845`，默认名 `OrangePro`（可被改名） | `app_ble.c` `m_adv_uuids`；`bd_xh_5102_config.h` `BLE_DEFAULT_NAME` |
| Buttonless DFU（无绑定）特征 `8EC90003-F315-4F60-9FB8-838830DAEA50`，服务 `FE59` | `ble_dfu.h`；`sdk_config.h` `NRF_DFU_BLE_BUTTONLESS_SUPPORTS_BONDS 0` |
| Bootloader 默认广播名 `OrangeProDfu`，支持 App 下发自定义 DFU 广播名 | boot `sdk_config.h` `NRF_DFU_BLE_ADV_NAME`；`ble_dfu_unbonded.c` `set_adv_name` |
| Bootloader 校验：`hw_version = 52`、`sd_req` 含 `0xB8`、ECDSA-P256 签名、双 bank、无活动 120 s 退出 | boot `sdk_config.h`；`make_dfu_zip.py` |
| 只允许 1 个 BLE 连接（AAPS/Loop 连着时设备不广播） | `NRF_SDH_BLE_TOTAL_LINK_COUNT 1` |
| 版本查询：NUS RX 写 `0xAA` 再写 `[0xBB,0x09]` → 回 `[0xBB,0x09,0xAA,fwMaj,fwMin,hwMaj,hwMin]`；收尾写 `0xCC` | `app_factory.c` `version_get`；iOS `RileyLinkBluetoothDevice.swift` |
| 订阅 NUS TX 后 FW≥3.3 主动推 26 B 状态帧 `[0xDD,0xFE,0xAA,fwMaj,fwMin,hwMaj,hwMin,vH,vL,level,…]` | `app_config.c` `cfg_send_status_pkt` |
| 电量：BAS `180F/2A19` 百分比；固件 ≤10% 亮低电指示 | `app_battery.c` |
| 蓝牙名、LED/震动设置存于 bootloader 下方 2 页，属于 DFU 保留区（8192 B），升级不擦除 | `bd_xh_5102_config.h` `FLASH_PAGE_0/1_ADDR`；boot `NRF_DFU_APP_DATA_AREA_SIZE 8192` |

## 1. 正常时
1. 扫描列表只显示：广播 IPS 服务的设备（改过名也能找到），以及广播名为 `OrangeProDfu` 或仅广播 `FE59` 的设备（标为"待恢复"）。
2. 连接后读出 FW、HW、电量并断开；HW 必须正好为 `1.1`，否则拒绝升级。
3. 升级前必须勾选 3 项确认：已在 AAPS/Loop/Trio/iAPS 中断开 RileyLink；当前没有进行中的大剂量；设备在手机 1 米内且手机电量 > 20%。
4. 升级包必须全部通过本地校验后才允许开始：只含 application；init 的 `type = APPLICATION`、`hw_version = 52`、`sd_req` 含 `0xB8`；`app_size` 等于 bin 长度；bin 的 SHA-256 与 init 中的 hash 一致；ECDSA-P256 签名能被内置的 xh5102 公钥验证通过。
5. 设备电量 ≤ 20% 时禁止升级；21–40% 时警告但允许。
6. 当前已是 3.5 时提示"已是最新"，需要二次确认才能重刷；选择旧版本包时提示"降级"。
   - 升级包版本来源：厂商与本项目的包 init 中 `fw_version` 一律是 `0xFF`，不能用来判断版本。内置包的版本来自随包元数据（3.5）；自选 zip 按文件名中的 `sw<主>.<次>_hw<主>.<次>` 解析，解析不出时记为"未知版本"，此时复核只要求设备重新上线、HW 仍为 1.1，并如实显示读到的 FW。
   - 文件名中的 hw 与设备 HW 不一致时拒绝。
7. 升级中屏幕常亮，显示阶段和百分比；完成后重新扫描、连接并读版本，读到的 FW 与升级包一致才显示"升级成功"。

## 2. 断连 / 重启 / 出错时
1. 进入 bootloader 之前失败：设备仍是旧固件，提示可以直接重试。
2. 传输中断：自动重试最多 3 次；仍然失败时提示设备处于"待恢复"状态，可重新扫描后继续刷写；同时说明 120 s 无操作后设备会自动回到旧固件。
3. Bootloader 拒绝（签名、硬件或 SD 不匹配）：显示明确的中文原因，不自动重试。
4. 扫描不到设备：提示设备可能正被 AAPS/Loop 等 App 连接（只允许 1 个连接）；iOS 上能检测到"本机其他 App 已连接该设备"时给出明确提示。
5. 切后台：iOS 继续传输（bluetooth-central 后台模式）；Android 用前台服务通知显示进度。
6. 升级完成但复核读不到版本：显示"传输已完成，未能复核"，提供"重新复核"按钮，不宣称成功。
7. 权限被拒（蓝牙 / 附近设备）：给出去系统设置的引导，不崩溃。

## 3. 已有数据影响
1. 不改写设备配置：蓝牙名、LED/震动设置位于 DFU 保留区，升级后保持不变。
2. 设备 MAC 不变、不建立绑定，AAPS/Loop 升级后重新连接即可，无需重新配对。
3. 不读写手机上 AAPS/Loop/Trio/iAPS 的任何数据。
4. 自选 zip 只在本地做校验，不上传任何数据；App 不需要联网。

## 验证要求（反自证）
- 纯逻辑（升级包解析与签名校验、版本帧解析、升级门控、复核判定）先写测试再实现，并提供 fail-before 或变异证据。
- 测试向量（`test-vectors/`，已用 `make_dfu_zip.py --verify` 交叉确认）：真实 3.5 包、3.4 包、厂商 3.3 包与 3.2 包（同一密钥，均为 hw=52、sd_req=0xB8，必须通过）、厂商 `sw1.0_hw2.6` 包（另一把密钥签名，必须被拒）、篡改 bin 或签名（必须被拒）、按 `dfu-cc.proto` 手工构造的 init（错误的 hw、sd_req、type 必须被拒）。
- 原生 DFU 传输无法在本机自动验证，必须标注"未验证"，留作真机检查。
- 由独立只读上下文复核。
