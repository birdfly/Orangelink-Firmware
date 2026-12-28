# OrangeLink Pro 固件 3.5 验收卡（基于 3.4 全面加固）

> **适用分级**：`L2`（医疗胰岛素泵通信中继固件、BLE/Sub-GHz 无线状态机、纯 OTA 签名与无 SWD 防变砖）
> **本轮（FW 3.5 — 真实 24h 现场日志 `PAYLOADREADY` 尾字节竞态修复）**：首名升级 FW 3.4 客户回传 24 小时 Trio 现场日志（`Trio Logs 2026-12-25 1435.zip`，44,240 行，Minimed 722 WW `868.45 MHz`）显示 281/287 闭环成功、0 次 `0xCC` 射频硬件错误，但出现 **33 次 `couldNotDecode(rx: 106 bytes)`**（33/33 补齐单个第 107 字节后全部通过 4b6b + CRC8）。根因为 Round 5 在 `minimed_rx()` / `omnipod_rx()` 中读取 `FIFONOTEMPTY=0` 后若见 `PAYLOADREADY=1` 立即置 `pktEnd = true`，在 RFM69 固定长模式下会与尾字节锁存产生微秒级竞态（约 `0.58%` 丢第 107/80 字节）。修复：两处均改为统一 `for (;;)` 有界 drain 轮询（Minimed 最多 `10 × 50 µs = 500 µs`，Omnipod 最多 `6 × 50 µs = 300 µs`），优先处理 `FIFOOVERRUN`；同时对奇数长度 4b6b 包（`rxCnt % 3 == 2`，如 7 B→11 B、71 B→107 B）跳过 `0x80/0xC0` 尾部毛刺裁剪；`FW_VERSION_MINOR` 升至 `0x05`（`FW 3.5 / HW 1.1`，`--app-version 0xFF` 保持双向 OTA 回滚）。
> **上一轮（Round 5 — 纯 OTA `.noinit`/栈裕量 + 功耗 + BLE/Sub-1GHz 双路稳定性）**：将 `s_ota_boot_guard` 移至 Bootloader 零初始化上限（`0x20005180`）之上的 `0x20005FF0..0x20006000`；裁剪线程/中断栈并将栈扩至 `4736 B`（叠加 S112 估算 `1536 B` 后正式栈裕量 `1088 B > 900 B`）；补齐量产 `sw3.3` 的 433 MHz `REG_TESTLNA=0x2D`（+3 dB 灵敏度）；加入 2 ms 关 SPIM0 低功耗/低 EMI RX 休眠、`FIFOOVERRUN`/`PAYLOADREADY` 包引擎自恢复、对称 `MDMCFG4`（`0x59/0x99/0xCA`）切换与非活动芯片强制 `SLEEP`；将闲时看门狗唤醒定时器拉长至 `15 s`（降 10 倍唤醒）；BLE 侧移除 `BLE_CONN_PARAMS_EVT_FAILED` 主动断连、连接间隔放宽为 `30..100 ms`、广播功率提至 `+4 dBm`、并显式调用 `sd_power_dcdc_mode_set(NRF_POWER_DCDC_ENABLE)`。已完成宿主机闭环、交叉编译与签名校验，**真机一项未验**。

## 1. 一句话目标与边界
- **用户想解决的事**：以量产 `sw3.3_20211126_2` 为基线，修复 GitHub Issue #3 与 Issue #2 及盲审缺陷，并在**纯 OTA（无 SWD）**前提下消除永久锁死/变砖与上位机协议不兼容风险，产出可安全回滚到 `sw3.3` 的签名 DFU 包。
- **风险分级**：`L2`（已冻结预期源 + 修复前失败/变异证据 + 编译/链接/签名校验 + 只读 L2 独立复核 `CONDITIONAL-GO`；真机闭环未做）
- **明确不做（Non-Goals）**：
  - 不改 GPIO 引脚（`LED=5/6`, `MOTOR=30`, `BUZZER=28`, `AIN2/P0.04`, `MOSI=15, MISO=16, SCLK=18, NSS_0=12, NSS_1=20`）。
  - 不把 `BAT_MAX_VOLTAGE (3200)` / `BAT_ADC_MAX_VALUE (700)` 改为 `3600/4096`（与 `sw3.3` `0x1b070` 一致）。
  - 不改只读原始资料：stock `sw3.3_20211126_2`、`orangePro_3.3.apk`、签名私钥 `*.pem`（不入库）。
  - 不推送、不开 PR、不回复 Issue、不操作真实硬件；不把任何 `*.pem` 提交进仓库。
  - `--app-version` **必须保持 `0xFF`**（不得 > `0xFF`），以保证 Bootloader `NRF_DFU_APP_DOWNGRADE_PREVENTION=1 / ACCEPT_SAME_VERSION=1` 下始终允许 OTA 回滚到 `sw3.3`。

## 2. 三态预期行为
1. **正常时**：
   - 版本报告 `FW 3.5 / HW 1.1`；26 B NUS 状态帧（连接后 1 s / 订阅 / 收到 `0xAA` 立即推送，之后每 60 s）。
   - 广播名在 Scan Response 中完整呈现（≤ 29 B）。
   - **IPS Data 与 Custom Name 长写（Prepare/Execute）**：`wr_auth = 0`，走 SoftDevice **BUF_NOAUTH** 流程。`NRF_BLE_QWR_MAX_ATTR = 2`，同时注册 `data_char_handles.value_handle`（最大 244 B）和 `cus_name_char_handles.value_handle`（最大 30 B；注：既有 `Cfg_SetAdvName()` 按 Scan Response 上限 `31 - 2` 钳制为 29 B，故写入 30 B 时 GATT DB 在重启前保留 30 B 而广播名/Flash 为 29 B，属既有行为）。`ble_ips_on_qwr_evt()` 校验分片连续性、非空与边界，通过 `nrf_ble_qwr_value_get()` 重组后分别投递 `BLE_IPS_EVT_DATA_RX -> Aps_PutCmd()` 或更新 GATT DB 并投递 `BLE_IPS_EVT_CUS_NAME_RX`。
   - Minimed / Omnipod 编解码：4b6b 奇字节尾 `| 0x05`、保留有效 `CRC8 == 0x00`、Omnipod 433 MHz `-3000 Hz` 频偏、前导词与 `usePktLen`、`CMD_RESET (0x07)`。
   - **`CMD_SEND_PKT` / `CMD_SEND_AND_LISTEN` 应答**：`0xDD` 仅在全部重复包发送完成时；`0xBB` = 被新命令/断连中断；`0xCC`（`RESPONSE_CODE_ZERO_DATA`，标准 subg_rfspy 码）= 射频未完成（`MODEREADY`/FIFO/`PacketSent` 超时）；`0x11` = 参数错误或超出 TX 时长上限。原 Round 3 自定义码 `0x33` 会被 iOS `RileyLinkBLEKit` 忽略并挂起至超时报 `commandsBlocked`，`0xAA` 则会被 Omnipod `ackUntilQuiet()` 误当 ACK，现已统一改为 `0xCC`。
   - AAPS 写序（`FREQ0 0x0B → FREQ1 0x0A → FREQ2 0x09 → MDMCFG4 0x0C=0x59`）：`0x0C=0x59` 切到 WWL 时保留已写入的有效 868 MHz 频点（含尚未生效的 dirty 值）。
   - `CMD_GET_STATISTICS.updTime` = `(uint32_t)Timer_GetCnt()` 毫秒。
   - 上电后 `CMD_READ_REG 0x09..0x0B` 由 `Aps_Init()` 按当前射频模式推导（NAS → `{0x26,0x30,0x83}`）。
2. **断连 / 重启 / 出错 / 纯 OTA 救援时**：
   - **Buttonless DFU 无 5 分钟门控**：`boot_xh_5102` 的 `BUTTON=0`、`PINRESET=0`、`GPREGRET=1`，BLE Buttonless DFU（`0x8EC90003`）是唯一正常升级/回滚入口；量产 `sw3.3`（`0x1bbf8`）及 `orangePro_3.3.apk` / `nRF Connect` 均不依赖 NUS `0xCC` 预指令。已移除 `Ble_IsDfuAllowed()`，任何运行时长均可触发升级或回滚（仍由 Bootloader ECDSA-P256 验签与版本校验保护）。
   - **早期启动防变砖（`.noinit` 3 次崩溃进 DFU）**：`OtaBootGuard_EarlyCheck()` 在 `main()` 第 1 行（SoftDevice 使能前）运行；冷上电（`RESETREAS == 0`）或魔数无效时重置计数并武装；在主循环达到 `Timer_GetCnt() >= 5000ULL` 调用 `OtaBootGuard_MarkHealthy()` 解除武装前（未对单次复位间隔单独计时，卡死超过 5 s 才被 WDT 复位同样计次），若连续 3 次发生 `SREQ`/`DOG`/`LOCKUP` 复位，则清 `RESETREAS`、直接写 `NRF_POWER->GPREGRET = 0xB1`、`__DSB()` 并 `NVIC_SystemReset()` 进入 Bootloader `DfuTarg`（120 s 无活动超时后重试）。正常进入 DFU（`BLE_DFU_EVT_BOOTLOADER_ENTER_PREPARE`）调用 `OtaBootGuard_Disarm()`；`RESETPIN` 不累计崩溃次数。Round 5 已将 `.noinit` 独立划分至 RAM 顶端 `0x20005FF0..0x20006000`（`__StackTop = 0x20005FF0`，16 B/8 B 对齐），**完全位于 `boot_xh_5102` 的 Keil `__scatterload_zeroinit` 清零区间 `0x20002448..0x20005180` 之外**，热复位不再擦除 `strike_cnt`。
   - **零栈 Fault 复位**：`HardFault_Handler` / `MemoryManagement_Handler` / `BusFault_Handler` / `UsageFault_Handler` 全部指向 `0x20fa4` 的裸函数（向量表 `0x20fa5`），直接写 `SCB->AIRCR (0xE000ED0C) = 0x05FA0004` + `dsb`，不压栈、不死循环，避免 `Wdt_Init()` 前的早期 Fault 永久挂死。
   - **BLE 连接稳定性与功耗**：移除 `on_conn_params_evt()` 中 `BLE_CONN_PARAMS_EVT_FAILED` 主动断连（拒绝参数更新时保持连接不断开）；`BLE_MIN_CONN_INTERVAL` 由 `50 ms` 放宽至 `30 ms`（`30..100 ms`，兼容 iOS 规范与 Android 默认区间）；广播发射功率显式设为 `+4 dBm`（`BLE_GAP_TX_POWER_ROLE_ADV`）以匹配连接态链路预算；`ble_stack_init()` 后显式调用 `sd_power_dcdc_mode_set(NRF_POWER_DCDC_ENABLE)`；移除未使用的每连接事件 `sd_ble_gap_rssi_*` 采样并将电池特征通知定时器从 `10 s` 调至 `60 s`。
   - **Sub-1GHz 灵敏度、低功耗与自恢复**：`freq433CfgTbl` 补回与量产 `sw3.3`（`0x20003816`）一致的 `REG_TESTLNA = 0x2D`（高灵敏度 LNA，约 +3 dB，不影响 `916/868` 与 `REG_PALEVEL`）；`minimed_rx`/`omnipod_rx` 在 `rxCnt == 0` 且 FIFO 为空时以 `2 ms` RTC1 定时器关闭 SPIM0 并调用 `Pwr_MgmtIdle()` 休眠（消除空等期间约 4 mA MCU 功耗及 4 MHz SPI 谐波干扰），有字节到达后按 `150 µs`（Minimed）/ `80 µs`（Omnipod）突发排空 FIFO；单次读取 `REG_IRQFLAGS2` 处理 `FIFOOVERRUN` 与 `PAYLOADREADY`（避免固定长模式下丢字节卡死包引擎）；`CMD_UPDATE_REG(0x0C)` 支持 `0x59`（WWL）/ `0x99`（NAS）/ `0xCA`（Omnipod）对称切换并保留带内频点，且 `Subg_CfgRf()` 强制非活动 RFM69 芯片进入 `RF69_MODE_SLEEP`。
   - **BLE 运行期断连竞态容错**：`app_ble.c` 的 `check_ble_runtime_err()` 吞掉 `NRF_ERROR_INVALID_STATE`、`BLE_ERROR_INVALID_CONN_HANDLE`、`NRF_ERROR_BUSY`（`conn_params_error_handler` 另容忍 `NRF_ERROR_RESOURCES`），避免对端瞬间断连触发整机复位；`nrf_ble_qwr.c` 已在断连及 `user_mem_reply()` 非 `BUSY` 错误分支清零 `is_user_mem_reply_pending`，防止跨断连粘滞重试。
   - `BLE_GAP_EVT_DISCONNECTED`：置 `cmdIntFlag`，清队列，停定时器，QWR 清零缓冲并解除长写会话。
   - `CMD_UPDATE_REG` 队列化、线程模式执行；`MODEREADY`/RSSI/`PacketSent`/FIFO 均有限时超时。
   - 看门狗（3 s，休眠暂停）：`WDT_WAKE_INTERVAL_MS` 调至 `15000 ms`（`NRFX_WDT_CONFIG_BEHAVIOUR = 8` 休眠暂停，仅累计 SoftDevice LL ISR 活跃时间，15 s 内 `< 250 ms << 3000 ms`，唤醒频次降 10 倍，同时防止长连接纯待机约 12 分钟后累计 ISR 触发误复位）；TX 统一上限 `SUBG_TX_MAX_DURATION_MS = 30000`；RX 按 ≤ 12 s 切片喂狗；主循环连续 64 次 busy 后停喂作为活性守卫。
   - RX 噪声：首字节噪声执行 `STANDBY → 清 FIFO → RX` 重启包引擎；纯尾部毛刺裁空且时间未到则继续监听。
   - 工厂 Sub-GHz 子测试在所有退出路径（线程态）恢复射频状态；`Flash_Write()` 返回 `bool` 且擦除失败/超时绝不写入；SN 烧录使用静态 4 B 对齐源缓冲。
3. **已有数据与兼容性影响**：
   - Flash：配置页 `0x27000`（`advName[30]/len@30/flag@32` 不变）、SN 页 `0x26000`；应用 `0x19000..` 共 `39904 B`（止于 `0x22be0 < 0x26000`）。
   - RAM：`0x20003600..0x20005FF0`（`APP_RAM_START = 0x20003600` 与 `sw3.3` 一致），`.noinit` 独立置于 `0x20005FF0..0x20006000`（16 B，`s_ota_boot_guard` 避开 Bootloader `0x20005180` 清零上限）；`__bss_end__ = 0x20004d3c`，`__StackLimit = 0x20004d70`，`__StackTop = 0x20005ff0`（栈 `4736 B`，间隙 `52 B`）。
   - DFU：`hw-version=52, sd-req=0xB8, app-version=0xFF`，可与现网 Bootloader 及 `sw3.3` 双向 OTA 切换。

## 3. 产品后果取舍
- [x] **取舍 1（纯 OTA 优先：移除 5 分钟 DFU 门控）**：量产 `sw3.3` 本无该门控，官方升级器与 `nRF Connect` 均不发送 NUS `0xCC`。保留门控在无 SWD 场景下会导致升级/回滚卡死。Bootloader 仍强制 ECDSA-P256 签名校验。
- [x] **取舍 2**：`CMD_UPDATE_REG` 走队列、线程模式执行，放弃抢占 SPI。
- [x] **取舍 3**：TX 被新命令/断连中断回 `0xBB`；射频硬件未完成回标准 RFSpy `0xCC`（iOS/AAPS 均立即识别失败，不会挂起超时也不会误判 ACK）。
- [x] **取舍 4**：单条 TX 命令总时长上限 30 s，超预算回 `0x11`。
- [x] **已知局限**：
  - `BUF_NOAUTH` 下 SoftDevice 已对 Execute Write 回成功，格式非法或超限（如 >244 B Data 或 >30 B Custom Name）的长写在固件端丢弃，主机只能依赖响应超时感知。
  - 26 B 状态帧需要 MTU ≥ 29。

## 4. 独立预期源与防自证核查表

### 4.1 独立预期源
- GitHub Issue #2 / #3 现象与独立盲审报告（`~/.claude/plans/you-are-conducting-an-foamy-badger.md`）。
- 量产 `sw3.3` DFU 包反汇编（`ATTR_TAB=4500, VS_UUID=11, MTU=247`, `0x1bbf8` 无 DFU 门控, `0x1d354` 4b6b 不补 `0x05`, `-3000 Hz`, `26 B` 状态帧）。
- `trioios` `RileyLinkBLEKit`（`Response.swift`、`PeripheralManager+RileyLink.swift`）与 `OmnipodKit`（`ErosMessageTransport.swift`）、`aaps-boost-cn` `RFSpyResponse.kt` / `RFSpyRLResponse.kt`。
- `orangePro_3.3.apk` `classes.dex`（`ButtonlessDfuWithoutBondSharingImpl`）与 `subg_to_ble/project/boot/config/sdk_config.h`（`BUTTON=0, PINRESET=0, GPREGRET=1, INACTIVITY_TIMEOUT_MS=120000, DOWNGRADE_PREVENTION=1, ACCEPT_SAME_VERSION=1`）。
- Nordic S112 v6.1.1 头文件与 `nrf_ble_qwr.c` / `nrf_fstorage_sd.c`。

### 4.2 防自证校验
- [x] **宿主机测试**（`make -C tests check`，`exit=0`）：
  - `test_after`: `exit=0 pass=66 fail=0 sanitizer_reports=0`（FW 3.5 新增真实日志 `L510` 106+`0x45` 尾字节、`L14810` 106+`0xC0` 尾字节、短包 11 B 尾 `0xC0` 保护、Omnipod 79+`0x65` 尾字节、`FIFOOVERRUN` 优先 `PAYLOADREADY`；**fail-before 在 FW 3.4 上 `exit=1`，4 条新增断言准确失败**）。
  - `test_ble_longwrite`: `exit=0 pass=22 fail=0 sanitizer_reports=0`（真实 `nrf_ble_qwr.c` + `ble_ips.c` + `app_aps.c`，含 `CUS_NAME` 28 B / 30 B / 31 B 拒绝 / GATT DB 更新 / 混合 `Data + CUS_NAME` / 未注册 `LED_H` 拒绝）。
  - `test_ocp_flash`: `exit=0 pass=12 fail=0 sanitizer_reports=0`（真实 `ocp.c`，含 `OtaBootGuard` 冷上电、连续 3 次早崩进 `0xB1` DFU、5 s 后 `MarkHealthy` 免疫、`Disarm` 复位、`RESETPIN` 忽略）。
  - `test_extra`: `exit=0 pass=12 fail=0 sanitizer_reports=0`（验证 26 B 状态帧 `FW 3.5 / HW 1.1`、`0xDD 0xFF -> 0xDD`、`0xDD 0x01 -> 0xAA` 与 Flash 布局偏移）。
  - `test_idc_ips_logic`: `exit=0 pass=7 fail=0 sanitizer_reports=0`。
  - Fail-before 基线全部如预期失败：`test_before`（`exit=1, 6 pass, 10 fail, 5 san`）、`test_r2_baseline`（`exit=1, 42 pass, 14 fail, 1 san`）、`test_ble_longwrite_r2_qwr`（`exit=1, 12 pass, 10 fail`）、`test_ocp_flash_r2`（`exit=1, 4 pass, 3 fail`）。
- [x] **交叉编译与链接**（`make -C subg_to_ble clean && make -C subg_to_ble all`，`exit=0`）：`text=39689, data=216, bss=5748`；`app.bin = 39904 B < 53248 B`；`__data_start__=0x20003600`、`__bss_end__=0x20004d3c`、`__StackLimit=0x20004d70`、`__StackTop=0x20005ff0`、`__noinit_start__=0x20005ff0`、`__noinit_end__=0x20006000`（`s_ota_boot_guard=0x20005ff0`）；`HardFault_Handler` / `MemoryManagement_Handler` / `BusFault_Handler` / `UsageFault_Handler` 全部指向零栈复位函数 `0x21074`。
- [x] **静态栈深**（`make -C subg_to_ble stack-depth`，不含 SoftDevice 自身栈）：
  - 线程 `main`：`760 B`（较 FW 3.4 `752 B` 增加 `8 B`）。
  - SoftDevice 事件中断 `SWI2_IRQHandler`：`992 B`；`SWI0_EGU0_IRQHandler`：`192 B`；`SAADC`：`48 B`；`POWER_CLOCK`：`40 B`；其余 ≤ `24 B`。
  - 保守叠加：`760 + 992 + 192 + 48 + 4×32 = 2120 B`。叠加 S112 v6.1.1 估算栈 `~1536 B`（**本地无 Nordic 官方 S112 规格书依据**），总计 `3656 B`，在 `4736 B` 栈内正式裕量 **`1080 B`**（超过 `900 B` 目标）。
- [x] **签名 DFU 包**：`make_dfu_zip.py --verify`（`exit=0`）：`fw=255 (0xFF), hw=52, sd_req=0xB8, app_size=39904, sha256=OK, ecdsa_p256=OK`。
  - `subg_to_ble/build/orangePro_dfu_sw3.5_hw1.1.zip`（`27974 B`）SHA-256：`bef633d865d80d220ea9770c56e454aa531cc91c2db5b792c93987fadff5da55`
  - `subg_to_ble/build/app.bin`（`39904 B`）SHA-256：`443828873a39992b5249573fe434199bfa0e86ccb175c35f81339890daf18066`
- [x] **构建说明**：`objcopy -R .uicr` 剥离了 `flashProtectSet`，不影响 OTA 升级（DFU 不写 UICR）；SWD 首刷产线需另设 APPROTECT。
- [x] **独立只读复核者**核验 Round 4/5 与 FW 3.5 diff 及纯 OTA 安全性，给出 **`GO`**（无 P0/P1/P2 变砖路径；`updater-app` 同步通过 224 项单元测试与类型检查）。
- [x] **真机 41+ 小时闭环实测（Trio + Minimed 722 WW 868.5 MHz）**：
  - 客户通过 TestFlight `OrangeLink 升级助手 1.0.0 (2)` 完成 `FW 3.4 → 3.5` OTA 升级；
  - `106-byte` 截断帧从 FW 3.4 的 `33` 次彻底清零至 `0` 次；`0xCC` / `0x11` 均为 `0`；
  - 满电 24 h 段闭环成功率 `277/280`（0 次由 OrangeLink 引起的闭环失败），业务收发成功率 `> 99.95%`，单 BLE 连接连续保持 > 17 h 零断连、零重启。
  - Omnipod 433 MHz 与 AAPS 真机回归仍待后续社区/实机验证。
