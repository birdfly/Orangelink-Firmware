# OrangeLink 升级助手（updater-app）

iOS + Android 共用一套代码（Expo SDK 58 + TypeScript，Continuous Native Generation）的 OrangeLink Pro 固件升级工具。
只做一件事：**扫描 → 读版本/电量 → 校验升级包 → 升级 → 复核**。验收标准见 [ACCEPTANCE.md](./ACCEPTANCE.md)（冻结，唯一事实来源）。

> [!WARNING]
> 真实蓝牙 DFU 传输（进入 bootloader、传输、断点续传、地址变化后重连、后台传输）**未验证**，必须先用一台可恢复的设备在真机上测试。

## 目录结构

```
updater-app/
├── App.tsx                     单栈状态机：扫描 → 设备 → 升级 → 结果
├── app.json                    名称/包名/权限/插件（CNG，ios/ android/ 由 prebuild 生成，不入库）
├── assets/firmware/            内置固件 orangePro_dfu_sw3.5_hw1.1.zip
├── modules/orange-dfu/         本地 Expo Module：封装 Nordic 官方 DFU 库
│   ├── ios/OrangeDfuModule.swift      NordicDFU 4.17（CocoaPods）
│   ├── android/.../OrangeDfuModule.kt  no.nordicsemi.android:dfu 2.11.0
│   ├── android/.../OrangeDfuService.kt DfuBaseService 子类（前台服务）
│   └── app.plugin.js                  声明前台服务 + 权限的 config plugin
├── src/core/                   纯 TS（无 RN 依赖，Jest 可测）
│   ├── dfuPackage.ts   解压/manifest/protobuf/SHA-256/ECDSA-P256/文件名版本
│   ├── deviceFrames.ts 版本帧 / 26 B 状态帧解析
│   ├── gate.ts         升级门控（允许/警告/阻断 + 中文原因）
│   ├── postCheck.ts    升级后复核判定
│   ├── scanFilter.ts   广播分类（正常 / 待恢复 / 忽略）+ 同一设备多包合并
│   ├── deviceMatch.ts  设备身份匹配（重试与复核只认刷的那一台）
│   └── dfuErrors.ts    原生错误码 → 中文提示 / 失败类型 / 重试策略
├── src/ble/bleClient.ts        react-native-ble-plx：权限、扫描、读版本与电量
├── src/dfu/dfuRunner.ts        调原生模块 + App 层自动重试
├── src/ui/                     中文界面
├── test-vectors/               真实固件包 + 篡改包（测试用）
├── tools/                      生成篡改包、实测签名字节范围的脚本
└── docs/evidence/              fail-before / pass-after / mutation / 参考校验器输出
```

## 开发与测试

```bash
cd updater-app
npm install
npx tsc --noEmit      # 类型检查
npx jest              # 纯逻辑单元测试（src/core）
```

测试的期望值只来自 ACCEPTANCE.md、参考校验器 `subg_to_ble/tools/make_dfu_zip.py --verify` 的输出、
真实文件、固件源码和 Nordic 库源码。反自证证据在 `docs/evidence/`：

| 文件 | 内容 |
|---|---|
| `reference-verifier.txt` | Python 参考校验器对全部测试向量的结果（地面真值） |
| `signed-range-probe.txt` | 签名字节范围实测（见下） |
| `fail-before.txt` / `fail-before-dfuErrors.txt` / `round1-fail-before.txt` | 先写测试、对桩实现运行的失败输出（含复核第 1 轮） |
| `pass-after.txt` / `round1-pass-after.txt` | 实现后全部通过的输出 |
| `mutation.txt` | 受控变异（关掉 hw_version 检查、电量边界 `<=`→`<`）被测试抓住的证据 |
| `test-corrections.md` | fail-before 之后对测试期望的修正及依据 |

### 签名字节范围（实测结论）

用 xh5102 公钥对厂商 3.2、3.3 包和本项目 3.4 包逐一尝试（`tools/probe_signed_range.py`）：

- ECDSA-P256/SHA-256 签名覆盖的是 **InitCommand 的序列化字节**（即 `Command` 字段 2 的内容），**不是**外层 `Command`；
- 签名 64 字节为 `r||s`，各 32 字节**小端**；公钥 `pk[64]` 为 `x||y`，各 32 字节小端；
- 3 个包全部是"InitCommand 验证通过、Command 验证失败"；`sw1.0_hw2.6` 包两种范围都失败（另一把密钥）。
- 与 bootloader `nrf_dfu_validation.c` 的 `pb_decoding_callback`（截取 init 字段内容）一致。
- init 中 `type` 实测为 0，对应 `dfu-cc.proto` 的 `FwType.APPLICATION = 0`；`op_code` 为 1（`INIT`）。

## 构建

### 生成原生工程

```bash
npx expo prebuild --clean
```

### Android APK

需要 JDK 17+（本机用 JDK 21）和 Android SDK：

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export ANDROID_HOME=$HOME/Library/Android/sdk
cd android && ./gradlew assembleRelease
# 产物：android/app/build/outputs/apk/release/app-release.apk
```

> [!IMPORTANT]
> Expo 模板默认用 **debug keystore** 给 release 包签名，只适合自测/侧载。正式分发前请生成自己的 keystore，
> 并在 `android/app/build.gradle` 的 `signingConfigs.release` 中配置（或用 EAS Build 管理签名）。
> 用不同签名的 APK 覆盖安装需要先卸载旧版。

### iOS（TestFlight / App Store）

1. 修改 `app.json` 中的 `ios.bundleIdentifier`（占位值 `com.birdfly.orangelinkupdater`，必须换成你开发者账号下可用的 ID）。
2. 先安装新版 CocoaPods：`brew install cocoapods`（需要 ≥ 1.15；本机 `/usr/local/bin/pod` 是 1.8.4，太旧，
   会报 `undefined method 'build_type'`。构建验证时用的是装在临时 GEM_HOME 里的 1.16.2，没有改全局环境）。
   然后 `npx expo prebuild --clean`，`cd ios && pod install`。
3. `open ios/OrangeLinkUpdater.xcworkspace`，在 Signing & Capabilities 中选择你的 Team。
4. 选择 "Any iOS Device (arm64)" → Product → Archive → Distribute App → App Store Connect → 上传，然后在 TestFlight 中分发。
5. 也可以用 EAS：`npx eas-cli@latest build -p ios --profile production` + `eas submit`。

编译检查（不签名）：

```bash
xcodebuild -workspace ios/OrangeLinkUpdater.xcworkspace -scheme OrangeLinkUpdater -sdk iphonesimulator \
  -configuration Release CODE_SIGNING_ALLOWED=NO build
```

### 修改包名 / Bundle ID

`app.json` → `ios.bundleIdentifier`、`android.package`，然后重新 `npx expo prebuild --clean`。不要手改 `ios/`、`android/`。

## 替换内置固件

1. 把新的已签名包放到 `assets/firmware/`，文件名必须符合 `…sw<主>.<次>_hw<主>.<次>….zip`（例如 `orangePro_dfu_sw3.5_hw1.1.zip`）。
2. 先用参考校验器确认：
   `python3 subg_to_ble/tools/make_dfu_zip.py --pubkey subg_to_ble/project/boot/src/public_key_xh5102.c --verify <zip>`
3. `shasum -a 256 <zip>`，更新 `src/core/bundledFirmware.ts` 中的 `fileName`、`sha256`、`version`、`hw`（4 个字段都要改；
   init 包里的 `fw_version` 恒为 0xFF，不能用来判断版本）。
4. 更新 `src/app/firmwareSource.ts` 中 `import bundledZip from '../../assets/firmware/<新文件名>'`。
5. 同步更新 `src/core/__tests__/constants.test.ts` 里的 pin（它对照 ACCEPTANCE.md 的值，需要同时更新验收卡），跑 `npx jest`。
6. 根目录 `.gitignore` 忽略 `*.zip`，已为 `updater-app/assets/firmware/*.zip` 和 `updater-app/test-vectors/*.zip` 加了例外。

## 关键行为

- **扫描**：只列出广播 IPS 服务 `0235733B-…` 的设备（改名也能找到），以及广播名为 `OrangeProDfu` / `OLDfu…` 或只广播 `FE59` 的设备（"待恢复"）。
  扫不到时提示可能被 AAPS/Loop 等占用；iOS 上还会用 `connectedDevices([IPS])` 检测"本机其他 App 已连接"。
- **读版本**：订阅 NUS TX，写 `0xAA`、`[0xBB,0x09]`，取版本帧或 ≥3.3 的 26 B 状态帧（先到为准），读 BAS 电量，写 `0xCC` 后断开。
- **校验**：只含 application、`type=APPLICATION`、`hw_version=52`、`sd_req` 含 `0xB8`、`app_size` = bin 长度、
  SHA-256 一致、xh5102 公钥验签；内置包另校验整包 SHA-256。
- **门控**：HW 必须 1.1；电量 ≤20% 阻断、21–40% 警告；3 项确认；同版本需二次确认；降级警告；文件名 hw 与设备不符阻断；
  待恢复设备跳过版本/电量但仍要求校验通过的包。
- **DFU 参数**：PRN 12、数据对象准备延时 300 ms、不保留绑定；Android 前台服务 + 原生重试 3 次（库内部会扫描 MAC/MAC+1）；
  iOS 使用备用广播名 `OLDfuXXXX`（库按名字找跳转后的 bootloader），App 层对传输中断最多自动重试 3 次。
- **错误分类**：进入 bootloader 前失败（旧固件完好，可直接重试）/ 传输中断（待恢复，可重新扫描继续，120 s 后自动回旧固件）/
  bootloader 拒绝（签名、硬件、SD 不匹配，显示原因，不自动重试）/ 升级包错误。
- **复核**：传输完成后重新扫描、连接、读版本，只有读到的 FW 与升级包一致才显示"升级成功"；读不到显示"传输已完成，未能复核"+"重新复核"。
- **只认刷的那一台**（`src/core/deviceMatch.ts`）：
  - 自动重试找待恢复设备：iOS 正常模式起刷只认本次生成的备用名 `OLDfuXXXX`；Android 只认 MAC 末字节 +1；
    从待恢复设备起刷只认同一个 ID（不再生成备用名）。找不到就停止自动重试，提示到"待恢复"列表手动继续。
  - 复核：正常模式起刷只认原设备 ID；Android 从待恢复起刷只认 bootloader MAC 末字节 −1 的设备
    （依据 `nrf_dfu_ble.c` `addr.addr[0] += 1`，uint8 回绕、不进位）；iOS 从待恢复起刷无法映射 ID，
    只有附近恰好 1 台正常模式设备时才读取，并要求用户点"确认这就是刚升级的设备"后才显示成功，否则"未能复核"。
- **开始传输前再校验**：每次调用原生 DFU 前重新读取并校验同一个文件（内置包对 pin，自选包对加载时的哈希）。
- **隐私**：不读写 AAPS/Loop/Trio/iAPS 数据，自选 zip 只在本地校验，代码中没有任何网络请求。
  **Release 版 APK 不含 `INTERNET` 权限**：config plugin 生成 `android/app/src/release/AndroidManifest.xml`，用
  `tools:node="remove"` 去掉它；debug 版保留，因为要从 Metro 开发服务器加载 JS。

## 已验证 vs 未验证

| 项目 | 状态 |
|---|---|
| 升级包解析、签名/哈希/字段校验（含真实厂商包、篡改包、手工构造 init、zip 重名条目、双命令 Packet、sd/bl_size） | 已验证（Jest） |
| 版本帧/状态帧解析、门控、复核判定（含设备身份确认）、广播分类与合并、错误码分类、设备匹配/MAC 推算 | 已验证（Jest） |
| Release APK 清单中无 INTERNET、有 connectedDevice 前台服务 | 已验证（aapt2 dump） |
| Release 版去掉 INTERNET 后运行是否正常（如 expo-asset 读取内置包） | **未验证** |
| `tsc --noEmit`、Android `assembleRelease`、iOS 模拟器 Release 编译 | 已验证（本机） |
| 真机扫描、读版本/电量（NUS 时序、BAS） | **未验证** |
| 真机 DFU 传输：buttonless 跳转、iOS 备用名重连、Android MAC+1 重连、断点续传 | **未验证** |
| 后台传输（iOS bluetooth-central、Android 14 前台服务通知） | **未验证** |
| 传输中断后的自动重试与"待恢复"继续刷写、120 s 自动回退 | **未验证** |
| 升级后蓝牙名/LED/震动设置保持、MAC 不变、AAPS/Loop 无需重新配对 | **未验证**（依据固件源码推断） |
| iOS"本机其他 App 已连接"检测是否能识别 Loop/Trio 的连接 | **未验证** |
