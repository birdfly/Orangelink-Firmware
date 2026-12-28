# Host test suite for OrangeLink Pro FW 3.5 (ASan + UBSan).
#
#   make -C tests check      build everything and assert the expected exit codes:
#     current sources ............ every suite exits 0 with no sanitizer report
#     BASELINE_MAIN (16f1f27) .... test_before exits != 0 (original Issue #2/#3 repro)
#     BASELINE_R2 (0ac74de) ...... optional local pre-remediation baseline when present in git
#
# Baseline sources are exported with `git archive` into build/src_<ref>/ (gitignored); the
# working tree is never modified.

REPO          := ..
FW            := ../subg_to_ble
BUILD         := build
BASELINE_MAIN ?= 16f1f27
BASELINE_R2   ?= 0ac74de
HAS_R2        := $(shell git -C $(REPO) rev-parse --verify -q $(BASELINE_R2)^{commit} >/dev/null 2>&1 && echo 1 || echo 0)

CC       ?= cc
SAN      := -fsanitize=address,undefined -fsanitize-address-use-after-return=always -fno-omit-frame-pointer
CFLAGS   := -g -O1 -std=gnu11 -w $(SAN)
RUN_ENV  := ASAN_OPTIONS=detect_stack_use_after_return=1:abort_on_error=0 UBSAN_OPTIONS=print_stacktrace=1

# ---------------------------------------------------------------- app-level suites (mocked radio)
app_inc = -Istubs -I$(1)/project/app/inc -I$(1)/boards -I$(1)/periph/rf69 -I$(1)/periph/motor \
          -I$(1)/periph/buzzer -I$(1)/periph/led -I$(1)/periph/onChip -I$(1)/lib/pump/encrypt \
          -I$(1)/userKit/fifo -I$(1)/userKit/utils -I$(1)/userKit/log -I$(1)/userKit/delay -I$(1)/userKit/assert
app_src = $(1)/project/app/src/app_aps.c $(1)/project/app/src/app_subg.c $(1)/project/app/src/app_battery.c \
          $(1)/project/app/src/app_factory.c $(1)/periph/rf69/rf69.c $(1)/periph/motor/motor.c \
          $(1)/periph/buzzer/buzzer.c $(1)/lib/pump/encrypt/4b6b.c $(1)/lib/pump/encrypt/manchester.c \
          $(1)/userKit/fifo/kit_fifo.c $(1)/userKit/utils/kit_utils.c $(1)/userKit/delay/kit_delay.c
APP_DEFS := -DBOARD_XH_5102 -include stubs/app_error.h

# ---------------------------------------------------------------- real SDK BLE sources on the host
BLE_INC  := -Istubs_ble $(addprefix -I$(FW)/,$(shell sed -n '/^INCLUDES := /,/^$$/p' $(FW)/Makefile | \
              tr ' ' '\n' | sed -n 's/^-I//p' | grep -v baremetal_include))
BLE_DEFS := -DSVCALL_AS_NORMAL_FUNCTION -DNRF52810_XXAA -DS112 -DSOFTDEVICE_PRESENT \
            -DNRF_SD_BLE_API_VERSION=6 -DBOARD_XH_5102 -include stubs_ble/host_cmsis_shim.h
ble_src  = $(1)/nrfSDK/components/ble/nrf_ble_qwr/nrf_ble_qwr.c
BLE_COMMON := $(FW)/lib/pump/ble_services/ble_ips/ble_ips.c $(FW)/nrfSDK/components/ble/common/ble_srv_common.c \
              $(FW)/project/app/src/app_aps.c $(FW)/lib/pump/encrypt/4b6b.c $(FW)/lib/pump/encrypt/manchester.c \
              $(FW)/userKit/fifo/kit_fifo.c $(FW)/userKit/utils/kit_utils.c

# ---------------------------------------------------------------- ocp.c (fstorage/WDT/RTC1 modelled)
ocp_inc  = -Istubs_ocp -Istubs -I$(1)/periph/onChip -I$(1)/boards -I$(1)/userKit/log
OCP_DEFS := -DBOARD_XH_5102 -DUSER_DEBUG -include stubs/app_error.h

.PHONY: all check clean
all: $(BUILD)/test_after $(BUILD)/test_ble_longwrite $(BUILD)/test_ocp_flash $(BUILD)/test_extra \
     $(BUILD)/test_idc_ips_logic $(BUILD)/test_before \
     $(if $(filter 1,$(HAS_R2)),$(BUILD)/test_r2_baseline $(BUILD)/test_ble_longwrite_r2_qwr $(BUILD)/test_ocp_flash_r2)

$(BUILD)/src_%/.stamp:
	@mkdir -p $(dir $@)
	git -C $(REPO) archive $* subg_to_ble | tar -x -C $(dir $@)
	@touch $@

# Production __aeabi_uldivmod_helper text extracted verbatim from baremetal_libc.c (no copy kept).
$(BUILD)/uldivmod_%.c: $(BUILD)/src_%/.stamp
	{ echo '#include <stdint.h>'; sed -n '/^void __aeabi_uldivmod_helper/,/^}/p' \
	  $(BUILD)/src_$*/subg_to_ble/project/app/src/baremetal_libc.c; } > $@
$(BUILD)/uldivmod_cur.c: $(FW)/project/app/src/baremetal_libc.c
	@mkdir -p $(BUILD)
	{ echo '#include <stdint.h>'; sed -n '/^void __aeabi_uldivmod_helper/,/^}/p' $<; } > $@

$(BUILD)/test_after: test_firmware_bugs.c stubs/host_stubs.c $(BUILD)/uldivmod_cur.c $(call app_src,$(FW))
	$(CC) $(CFLAGS) -DFW34_AFTER $(APP_DEFS) $(call app_inc,$(FW)) $^ -o $@

$(BUILD)/test_r2_baseline: test_firmware_bugs.c stubs/host_stubs.c $(BUILD)/uldivmod_$(BASELINE_R2).c $(BUILD)/src_$(BASELINE_R2)/.stamp
	$(CC) $(CFLAGS) -DFW34_AFTER -DHOST_FLASH_WRITE_VOID $(APP_DEFS) $(call app_inc,$(BUILD)/src_$(BASELINE_R2)/subg_to_ble) \
	  test_firmware_bugs.c stubs/host_stubs.c $(BUILD)/uldivmod_$(BASELINE_R2).c \
	  $(call app_src,$(BUILD)/src_$(BASELINE_R2)/subg_to_ble) -o $@

$(BUILD)/test_before: test_firmware_bugs.c stubs/host_stubs.c $(BUILD)/src_$(BASELINE_MAIN)/.stamp
	$(CC) $(CFLAGS) -DHOST_FLASH_WRITE_VOID $(APP_DEFS) $(call app_inc,$(BUILD)/src_$(BASELINE_MAIN)/subg_to_ble) \
	  test_firmware_bugs.c stubs/host_stubs.c $(call app_src,$(BUILD)/src_$(BASELINE_MAIN)/subg_to_ble) -o $@

$(BUILD)/test_ble_longwrite: test_ble_longwrite.c $(call ble_src,$(FW)) $(BLE_COMMON)
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(BLE_DEFS) $(BLE_INC) $^ -o $@

# Mutation: pre-remediation nrf_ble_qwr.c/.h (no BUF_NOAUTH path) with the current ble_ips.c.
$(BUILD)/test_ble_longwrite_r2_qwr: test_ble_longwrite.c $(BUILD)/src_$(BASELINE_R2)/.stamp $(BLE_COMMON)
	$(CC) $(CFLAGS) $(BLE_DEFS) -I$(BUILD)/src_$(BASELINE_R2)/subg_to_ble/nrfSDK/components/ble/nrf_ble_qwr $(BLE_INC) \
	  test_ble_longwrite.c $(call ble_src,$(BUILD)/src_$(BASELINE_R2)/subg_to_ble) $(BLE_COMMON) -o $@

$(BUILD)/test_ocp_flash: test_ocp_flash.c $(FW)/periph/onChip/ocp.c
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(OCP_DEFS) $(call ocp_inc,$(FW)) $^ -o $@

$(BUILD)/test_ocp_flash_r2: test_ocp_flash.c $(BUILD)/src_$(BASELINE_R2)/.stamp
	$(CC) $(CFLAGS) $(OCP_DEFS) -DHOST_FLASH_WRITE_VOID $(call ocp_inc,$(BUILD)/src_$(BASELINE_R2)/subg_to_ble) \
	  test_ocp_flash.c $(BUILD)/src_$(BASELINE_R2)/subg_to_ble/periph/onChip/ocp.c -o $@

$(BUILD)/test_extra: test_extra_units.c $(FW)/project/app/src/app_config.c $(FW)/userKit/fifo/kit_fifo.c $(FW)/userKit/utils/kit_utils.c
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(APP_DEFS) -Istubs_extra $(call app_inc,$(FW)) $^ -o $@

$(BUILD)/test_idc_ips_logic: test_idc_ips_logic.c $(FW)/project/app/src/app_indication.c $(FW)/userKit/delay/kit_delay.c
	@mkdir -p $(BUILD)
	$(CC) $(CFLAGS) $(APP_DEFS) $(call app_inc,$(FW)) $^ -o $@

# expect <binary> <0|nonzero>: run it, check the exit code, fail on any sanitizer report for
# binaries that are expected to pass.
define expect
	@printf '%-34s ' "$(notdir $(1))"; \
	$(RUN_ENV) ./$(1) > $(1).log 2>&1; rc=$$?; \
	san=$$(grep -c -E 'runtime error|ERROR: AddressSanitizer' $(1).log); \
	pass=$$(grep -c '^PASS' $(1).log); fail=$$(grep -c '^FAIL' $(1).log); \
	echo "exit=$$rc pass=$$pass fail=$$fail sanitizer_reports=$$san"; \
	if [ "$(2)" = "0" ]; then [ $$rc -eq 0 ] && [ $$san -eq 0 ] || { cat $(1).log; exit 1; }; \
	else [ $$rc -ne 0 ] || { echo "expected failure but passed"; exit 1; }; fi
endef

check: all
	$(call expect,$(BUILD)/test_after,0)
	$(call expect,$(BUILD)/test_ble_longwrite,0)
	$(call expect,$(BUILD)/test_ocp_flash,0)
	$(call expect,$(BUILD)/test_extra,0)
	$(call expect,$(BUILD)/test_idc_ips_logic,0)
	$(call expect,$(BUILD)/test_before,nonzero)
ifeq ($(HAS_R2),1)
	$(call expect,$(BUILD)/test_r2_baseline,nonzero)
	$(call expect,$(BUILD)/test_ble_longwrite_r2_qwr,nonzero)
	$(call expect,$(BUILD)/test_ocp_flash_r2,nonzero)
endif
	@echo "check: all expected exit codes observed"

clean:
	rm -rf $(BUILD)
