TOOLCHAIN ?= $(lastword /usr/bin $(wildcard $(HOME)/Library/Android/sdk/ndk/*/toolchains/llvm/prebuilt/darwin-x86_64/bin))
CC        := $(TOOLCHAIN)/clang
LD        := $(TOOLCHAIN)/ld.lld
OBJCOPY   := $(TOOLCHAIN)/llvm-objcopy
SIZE      := $(TOOLCHAIN)/llvm-size
NM        := $(TOOLCHAIN)/llvm-nm

BUILD_DIR := build
TARGET    := $(BUILD_DIR)/app
LDSCRIPT  := project/app/build/app_s112_nrf52810.ld

CFLAGS := --target=thumbv7em-none-eabi \
          -mcpu=cortex-m4 -mfloat-abi=soft -mthumb \
          -Os -ffunction-sections -fdata-sections -fshort-enums -fstack-usage \
          -fno-builtin -fno-stack-protector -nostdlib \
          -std=gnu99 -Wall -Wno-unused-function -Wno-unused-variable \
          -Wno-deprecated-declarations -Wno-address-of-packed-member \
          -Wno-missing-braces -Wno-format

DEFINES := \
  -DBOARD_XH_5102 \
  -DBL_SETTINGS_ACCESS_ONLY \
  -DNRF_DFU_SVCI_ENABLED \
  -DNRF_DFU_TRANSPORT_BLE=1 \
  -DCONFIG_GPIO_AS_PINRESET \
  -DFLOAT_ABI_SOFT \
  -DNRF52810_XXAA \
  -DNRF52_PAN_74 \
  -DNRF_SD_BLE_API_VERSION=6 \
  -DS112 \
  -DSOFTDEVICE_PRESENT \
  -DSWI_DISABLE0 \
  -D__HEAP_SIZE=0 \
  -D__STACK_SIZE=4736 \
  -D__STARTUP_CLEAR_BSS \
  -D__START=main

INCLUDES := \
  -Iproject/app/baremetal_include \
  -Iproject/app/config \
  -Iproject/app/inc \
  -Iboards \
  -Iperiph/motor \
  -Iperiph/buzzer \
  -Iperiph/led \
  -Iperiph/onChip \
  -Iperiph/rf69 \
  -Ilib/pump/ble_services/ble_ips \
  -Ilib/pump/encrypt \
  -IuserKit/assert \
  -IuserKit/delay \
  -IuserKit/fifo \
  -IuserKit/heap \
  -IuserKit/log \
  -IuserKit/utils \
  -InrfSDK/components \
  -InrfSDK/components/toolchain/cmsis/include \
  -InrfSDK/components/ble/ble_advertising \
  -InrfSDK/components/ble/ble_db_discovery \
  -InrfSDK/components/ble/ble_link_ctx_manager \
  -InrfSDK/components/ble/ble_racp \
  -InrfSDK/components/ble/ble_services/ble_bas \
  -InrfSDK/components/ble/ble_services/ble_dfu \
  -InrfSDK/components/ble/ble_services/ble_nus \
  -InrfSDK/components/ble/common \
  -InrfSDK/components/ble/nrf_ble_gatt \
  -InrfSDK/components/ble/nrf_ble_qwr \
  -InrfSDK/components/ble/peer_manager \
  -InrfSDK/components/libraries/atomic \
  -InrfSDK/components/libraries/atomic_fifo \
  -InrfSDK/components/libraries/atomic_flags \
  -InrfSDK/components/libraries/balloc \
  -InrfSDK/components/libraries/bootloader \
  -InrfSDK/components/libraries/bootloader/ble_dfu \
  -InrfSDK/components/libraries/bootloader/dfu \
  -InrfSDK/components/libraries/crc16 \
  -InrfSDK/components/libraries/crc32 \
  -InrfSDK/components/libraries/crypto \
  -InrfSDK/components/libraries/delay \
  -InrfSDK/components/libraries/ecc \
  -InrfSDK/components/libraries/experimental_section_vars \
  -InrfSDK/components/libraries/fds \
  -InrfSDK/components/libraries/fifo \
  -InrfSDK/components/libraries/fstorage \
  -InrfSDK/components/libraries/gpiote \
  -InrfSDK/components/libraries/hardfault \
  -InrfSDK/components/libraries/hci \
  -InrfSDK/components/libraries/log \
  -InrfSDK/components/libraries/log/src \
  -InrfSDK/components/libraries/mem_manager \
  -InrfSDK/components/libraries/memobj \
  -InrfSDK/components/libraries/mpu \
  -InrfSDK/components/libraries/mutex \
  -InrfSDK/components/libraries/pwm \
  -InrfSDK/components/libraries/pwr_mgmt \
  -InrfSDK/components/libraries/queue \
  -InrfSDK/components/libraries/ringbuf \
  -InrfSDK/components/libraries/scheduler \
  -InrfSDK/components/libraries/slip \
  -InrfSDK/components/libraries/sortlist \
  -InrfSDK/components/libraries/stack_guard \
  -InrfSDK/components/libraries/strerror \
  -InrfSDK/components/libraries/svc \
  -InrfSDK/components/libraries/timer \
  -InrfSDK/components/libraries/uart \
  -InrfSDK/components/libraries/util \
  -InrfSDK/components/softdevice/common \
  -InrfSDK/components/softdevice/s112/headers \
  -InrfSDK/components/softdevice/s112/headers/nrf52 \
  -InrfSDK/external/fprintf \
  -InrfSDK/external/segger_rtt \
  -InrfSDK/external/utf_converter \
  -InrfSDK/integration/nrfx \
  -InrfSDK/integration/nrfx/legacy \
  -InrfSDK/modules/nrfx \
  -InrfSDK/modules/nrfx/drivers/include \
  -InrfSDK/modules/nrfx/hal \
  -InrfSDK/modules/nrfx/mdk

C_SRCS := \
  project/app/build/RTE/Device/nRF52810_xxAA/system_nrf52810.c \
  project/app/src/app_sys.c \
  project/app/src/app_ble.c \
  project/app/src/app_battery.c \
  project/app/src/app_aps.c \
  project/app/src/app_indication.c \
  project/app/src/app_subg.c \
  project/app/src/main.c \
  project/app/src/app_factory.c \
  project/app/src/app_config.c \
  nrfSDK/components/ble/common/ble_advdata.c \
  nrfSDK/components/ble/ble_advertising/ble_advertising.c \
  nrfSDK/components/ble/common/ble_conn_params.c \
  nrfSDK/components/ble/common/ble_conn_state.c \
  nrfSDK/components/ble/ble_link_ctx_manager/ble_link_ctx_manager.c \
  nrfSDK/components/ble/common/ble_srv_common.c \
  nrfSDK/components/ble/nrf_ble_gatt/nrf_ble_gatt.c \
  nrfSDK/components/ble/nrf_ble_qwr/nrf_ble_qwr.c \
  nrfSDK/components/ble/ble_services/ble_dfu/ble_dfu.c \
  nrfSDK/components/ble/ble_services/ble_dfu/ble_dfu_unbonded.c \
  nrfSDK/components/ble/ble_services/ble_bas/ble_bas.c \
  nrfSDK/components/ble/ble_services/ble_nus/ble_nus.c \
  nrfSDK/integration/nrfx/legacy/nrf_drv_clock.c \
  nrfSDK/modules/nrfx/soc/nrfx_atomic.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_clock.c \
  nrfSDK/modules/nrfx/drivers/src/prs/nrfx_prs.c \
  nrfSDK/integration/nrfx/legacy/nrf_drv_spi.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_spim.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_wdt.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_pwm.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_saadc.c \
  nrfSDK/modules/nrfx/drivers/src/nrfx_power.c \
  nrfSDK/components/libraries/util/app_error.c \
  nrfSDK/components/libraries/util/app_error_weak.c \
  nrfSDK/components/libraries/util/app_error_handler_gcc.c \
  nrfSDK/components/libraries/timer/app_timer.c \
  nrfSDK/components/libraries/util/app_util_platform.c \
  nrfSDK/components/libraries/util/nrf_assert.c \
  nrfSDK/components/libraries/atomic_fifo/nrf_atfifo.c \
  nrfSDK/components/libraries/atomic_flags/nrf_atflags.c \
  nrfSDK/components/libraries/atomic/nrf_atomic.c \
  nrfSDK/components/libraries/balloc/nrf_balloc.c \
  nrfSDK/external/fprintf/nrf_fprintf.c \
  nrfSDK/external/fprintf/nrf_fprintf_format.c \
  nrfSDK/components/libraries/memobj/nrf_memobj.c \
  nrfSDK/components/libraries/pwr_mgmt/nrf_pwr_mgmt.c \
  nrfSDK/components/libraries/ringbuf/nrf_ringbuf.c \
  nrfSDK/components/libraries/experimental_section_vars/nrf_section_iter.c \
  nrfSDK/components/libraries/strerror/nrf_strerror.c \
  nrfSDK/components/libraries/fstorage/nrf_fstorage_sd.c \
  nrfSDK/components/libraries/fstorage/nrf_fstorage.c \
  nrfSDK/components/libraries/fifo/app_fifo.c \
  nrfSDK/components/libraries/log/src/nrf_log_backend_rtt.c \
  nrfSDK/components/libraries/log/src/nrf_log_backend_serial.c \
  nrfSDK/components/libraries/log/src/nrf_log_default_backends.c \
  nrfSDK/components/libraries/log/src/nrf_log_frontend.c \
  nrfSDK/components/libraries/log/src/nrf_log_str_formatter.c \
  nrfSDK/components/libraries/bootloader/dfu/nrf_dfu_svci.c \
  nrfSDK/external/segger_rtt/SEGGER_RTT.c \
  nrfSDK/external/segger_rtt/SEGGER_RTT_printf.c \
  nrfSDK/components/softdevice/common/nrf_sdh.c \
  nrfSDK/components/softdevice/common/nrf_sdh_ble.c \
  nrfSDK/components/softdevice/common/nrf_sdh_soc.c \
  userKit/fifo/kit_fifo.c \
  userKit/delay/kit_delay.c \
  userKit/utils/kit_utils.c \
  userKit/log/kit_log.c \
  periph/led/led.c \
  periph/motor/motor.c \
  periph/buzzer/buzzer.c \
  periph/onChip/ocp.c \
  periph/rf69/rf69.c \
  lib/pump/ble_services/ble_ips/ble_ips.c \
  lib/pump/encrypt/4b6b.c \
  lib/pump/encrypt/manchester.c \
  project/app/src/baremetal_libc.c

ASM_SRCS := \
  nrfSDK/modules/nrfx/mdk/gcc_startup_nrf52810.S

OBJS := $(addprefix $(BUILD_DIR)/obj/,$(C_SRCS:.c=.o)) $(addprefix $(BUILD_DIR)/obj/,$(ASM_SRCS:.S=.o))

LDFLAGS := -T $(LDSCRIPT) --gc-sections -Map=$(TARGET).map

.PHONY: all clean verify stack-report stack-depth

all: $(TARGET).bin $(TARGET).hex
	$(SIZE) $(TARGET).elf

$(BUILD_DIR)/obj/%.o: %.c
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) $(DEFINES) $(INCLUDES) -c $< -o $@

$(BUILD_DIR)/obj/%.o: %.S
	@mkdir -p $(dir $@)
	$(CC) $(CFLAGS) $(DEFINES) $(INCLUDES) -c $< -o $@

$(TARGET).elf: $(OBJS) $(LDSCRIPT)
	$(LD) $(LDFLAGS) $(OBJS) -o $@

$(TARGET).bin: $(TARGET).elf
	$(OBJCOPY) -O binary -R .uicr $< $@

$(TARGET).hex: $(TARGET).elf
	$(OBJCOPY) -O ihex -R .uicr $< $@

# Worst static frames (bytes) from the -fstack-usage .su files of the last build.
stack-report: all
	@find $(BUILD_DIR)/obj -name '*.su' -exec cat {} + | sort -t'	' -k2 -n -r | head -25

# Static worst-case call-chain depth per root (direct calls + nrf_sdh observer tables + the
# function-pointer callbacks listed here). Estimate only: see tools/stack_depth.py.
OBJDUMP := $(TOOLCHAIN)/llvm-objdump
READELF := $(TOOLCHAIN)/llvm-readelf
TIMER_CBS := batt_low_check_handle buzzer_timer_handle led_timer_handle battery_level_update_handle \
             cfg_status_timer_handle cfg_update_handle wdt_wake_timer_handle motor_timer_handle \
             motor_test_handle state_check_handle ble_ips_timer_tick_handle subg_rx_poll_timer_handle
STACK_EDGES := nrf_ble_qwr_on_ble_evt:nrf_qwr_evt_handler ble_ips_on_qwr_evt:ips_data_handler \
               ble_ips_on_ble_evt:ips_data_handler ble_nus_on_ble_evt:nus_data_handler \
               nrf_fstorage_sys_evt_handler:flash_event_handle \
               $(foreach h,$(TIMER_CBS),SWI0_EGU0_IRQHandler:$(h) timeout_handler_exec:$(h))
STACK_ROOTS := main SWI2_IRQHandler SWI0_EGU0_IRQHandler RTC1_IRQHandler SPIM0_SPIS0_SPI0_IRQHandler \
               SAADC_IRQHandler PWM0_IRQHandler POWER_CLOCK_IRQHandler WDT_IRQHandler
stack-depth: all
	@python3 tools/stack_depth.py --elf $(TARGET).elf --objdump $(OBJDUMP) --readelf $(READELF) \
	  --su-dir $(BUILD_DIR)/obj $(addprefix --root ,$(STACK_ROOTS)) $(addprefix --edge ,$(STACK_EDGES))

clean:
	rm -rf $(BUILD_DIR)
