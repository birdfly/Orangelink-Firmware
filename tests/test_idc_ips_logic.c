#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <stdlib.h>

#include "host_stubs.h"
#include "app_indication.h"
#include "app_ble.h"
#include "app_battery.h"
#include "app_config.h"
#include "led.h"
#include "motor.h"
#include "buzzer.h"

/* Stubs for compiling app_indication.c directly on host */
static int s_last_led = -1;
static int s_led_calls = 0;
static int s_last_motor = -1;
static bool s_batt_low = false;
static eBleState_t s_ble_state = BLE_STATE_ADV;

void Led_Init(void) {}
void Led_Ctrl(eLedAction_t action, uint16_t times) { (void)times; s_last_led = (int)action; s_led_calls++; }
void Motor_Init(void) {}
void Motor_Ctrl(eMtrAction_t action, uint16_t times) { (void)times; s_last_motor = (int)action; }
void Motor_StopImmediate(void) {}
void Buzzer_Init(void) {}
void Buzzer_Ctrl(eBuzAction_t action, uint16_t times) { (void)action; (void)times; }
void Buzzer_StopImmediate(void) {}
bool Batt_IsLow(void) { return s_batt_low; }
eBleState_t Ble_GetState(void) { return s_ble_state; }
uint8_t Cfg_GetMotionData0(void) { return 1; }
uint8_t Cfg_GetMotionData1(void) { return 1; }
void nrf_delay_ms(uint32_t ms) { (void)ms; }
void nrf_delay_us(uint32_t us) { (void)us; }

static host_timer_t *s_timers[16];
static int s_timer_cnt = 0;
host_stub_state_t g_host;

uint32_t app_timer_create(host_timer_t **id, int mode, host_timer_cb_t cb) {
    (*id)->mode = mode; (*id)->cb = cb; (*id)->running = false;
    if (s_timer_cnt < 16) s_timers[s_timer_cnt++] = *id;
    return 0;
}
uint32_t app_timer_start(host_timer_t *id, uint32_t ticks, void *ctx) {
    id->ticks = ticks; id->ctx = ctx; id->running = true; return 0;
}
uint32_t app_timer_stop(host_timer_t *id) { id->running = false; return 0; }

static int g_failures = 0;
#define EXPECT(cond, name, msg) do { \
    if (!(cond)) { fprintf(stderr, "FAIL [%s]: %s\n", name, msg); g_failures++; } \
    else { printf("PASS [%s]\n", name); } \
} while (0)

int main(void) {
    printf("=== OrangeLink Pro Indication Logic Tests ===\n");

    /* 1. Idc_ClearLowPower() recovery from INDICATE_LOW_POWER (prio 2) to ADV/CONNECTED (prio 1) */
    s_last_led = -1; s_led_calls = 0; s_batt_low = true; s_ble_state = BLE_STATE_ADV;
    Idc_Init();
    EXPECT(s_last_led == LED_ACT_RED_LIGHT,
           "idc_init_low_power_red_led",
           "Low-power init did not set LED_ACT_RED_LIGHT");

    /* Without Idc_ClearLowPower(), INDICATE_ADV (prio 1) is blocked by INDICATE_LOW_POWER (prio 2) */
    int calls_before = s_led_calls;
    Idc_SetType(INDICATE_ADV);
    EXPECT(s_led_calls == calls_before && s_last_led == LED_ACT_RED_LIGHT,
           "idc_low_power_blocks_lower_prio",
           "INDICATE_ADV unexpectedly overrode INDICATE_LOW_POWER without clear");

    /* Fresh batteries installed: Idc_ClearLowPower() returns true and allows ADV & CONNECTED */
    s_batt_low = false;
    bool cleared1 = Idc_ClearLowPower();
    bool cleared2 = Idc_ClearLowPower();
    Idc_SetType(INDICATE_ADV);
    EXPECT(cleared1 == true && cleared2 == false &&
           s_last_led == LED_ACT_RED_TWINKLE && s_led_calls == calls_before + 1,
           "idc_clear_low_power_allows_adv",
           "Idc_ClearLowPower() did not return true once and allow transition to INDICATE_ADV");

    Idc_SetType(INDICATE_CONNECTED);
    EXPECT(s_last_led == LED_ACT_YELLOW_TWINKLE,
           "idc_adv_to_connected_after_recovery",
           "Transition to INDICATE_CONNECTED failed after low-power recovery");

    /* 2. Idc_ClearLowPower() must NOT clear higher-priority factory test state */
    Idc_SetType(INDICATE_FAC_TEST_START);
    calls_before = s_led_calls;
    bool cleared_fac = Idc_ClearLowPower();
    Idc_SetType(INDICATE_ADV);
    EXPECT(cleared_fac == false && s_led_calls == calls_before,
           "idc_clear_low_power_preserves_fac_test",
           "Idc_ClearLowPower() wrongly cleared INDICATE_FAC_TEST_START");

    /* 2b. Boot low-battery -> fresh battery swap -> state_check_handle() timer recovers without flag */
    Idc_SetType(INDICATE_FAC_TEST_STOP); /* reset curIndication to INDICATE_IDLE */
    s_last_led = -1; s_led_calls = 0; s_batt_low = true; s_ble_state = BLE_STATE_ADV; s_timer_cnt = 0;
    Idc_Init();
    EXPECT(s_last_led == LED_ACT_RED_LIGHT && s_timer_cnt >= 1,
           "idc_boot_low_sets_red_and_timer",
           "Boot low-battery did not set red LED and schedule stateCheckTimer");
    s_batt_low = false;
    host_timer_t *st_tmr = s_timers[s_timer_cnt - 1];
    st_tmr->cb(st_tmr->ctx);
    EXPECT(s_last_led == LED_ACT_RED_TWINKLE,
           "idc_state_check_recovers_from_boot_low",
           "state_check_handle() did not clear INDICATE_LOW_POWER and restore INDICATE_ADV");

    /* ble_ips pending_resp_cnt_notify and QWR Long Write checks moved to test_ble_longwrite.c,
     * which links the production ble_ips.c / nrf_ble_qwr.c instead of mirrored copies. */
    printf("=== Logic Summary: %d failure(s) ===\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
