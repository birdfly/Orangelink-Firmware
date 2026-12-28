# 测试期望修正记录（反自证留痕）

任何在 fail-before 之后对测试期望的修改都记录在这里，并注明依据（只能来自 ACCEPTANCE.md / 参考校验器 / 真实文件 / 固件源码）。

## #1 gate.test.ts › combined › reports every blocking reason

- 原期望：`['BATTERY_CRITICAL', 'CHECKLIST_INCOMPLETE', 'HW_UNSUPPORTED']`
- 新期望：额外包含 `PACKAGE_HW_MISMATCH`
- 依据：该用例设备 HW = 1.0、升级包（文件名）hw = 1.1。ACCEPTANCE §1.6 第二条"文件名中的 hw 与设备 HW 不一致时拒绝"，
  因此该拒绝原因本就应出现；原期望遗漏了它。修改方向是**增加**一条阻断原因，没有放宽任何断言。

## #2 dfuErrors.test.ts › bootloader rejection › ios 32 / android 0x040C（复核第 1 轮 P1-5）

- 原期望：消息包含"签名"
- 新期望：消息包含"哈希"，且**不得**包含"签名"
- 依据：nRF5 SDK `nrf_dfu_validation.c:999-1002` —— `NRF_DFU_EXT_ERROR_VERIFICATION_FAILED` 只在 `postvalidate()` 的
  `fw_hash_ok()` 失败时返回（全文件仅此一处），即写入后的固件哈希校验失败；签名失败由
  `nrf_dfu_validation_signature_check()` 返回 `NRF_DFU_RES_CODE_INVALID_OBJECT`（iOS 15 / Android 0x0205），
  已新增对应断言。原期望错误地把 32 当成签名错误。

## #3 dfuErrors.test.ts / postCheck.test.ts 调用签名变化（非期望值变化）

- `shouldAutoRetry(platform, kind, n)` 改为 `shouldAutoRetry(platform, failure, n)`，以便按 `cause`（蓝牙关闭）禁止自动重试；
  旧用例只是把 `kind` 包成 `{ kind }`，期望值不变。
- `evaluatePostCheck` 新增必填 `identity` 字段；旧用例统一补 `identity: 'exact'`（与旧语义相同），期望值不变。
