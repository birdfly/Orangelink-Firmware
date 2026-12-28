/*
 * Host test for periph/onChip/ocp.c Flash_Write() (production source, compiled with -DUSER_DEBUG
 * so the Mach-O host does not see the ".uicr" section attribute).
 *
 * fstorage is modelled like nrf_fstorage_sd: an operation is accepted (NRF_SUCCESS), stays busy for
 * a few nrf_pwr_mgmt_run() wake-ups, then the SoC event handler sets the state back to idle and
 * calls the instance's evt_handler with the operation result -- in that order, in one "ISR".
 * nrf_pwr_mgmt_run() advances RTC1 by ~1 ms per call so ocp.c's own Timer_GetCnt() moves.
 */
#include <stdio.h>
#include "ocp_host.h"
#include "app_timer.h"
#include "ocp.h"

static int g_failures = 0;
#define EXPECT(cond, name, msg) do { \
    if (!(cond)) { printf("FAIL [%s]: %s\n", (name), (msg)); g_failures++; } \
    else { printf("PASS [%s]\n", (name)); } \
} while (0)

host_rtc_t g_host_rtc1;
host_power_t g_host_power;
static uint32_t s_resetreas = 0;
static uint32_t s_resetreas_cleared = 0;
static int s_sys_reset_calls = 0;
static uint32_t s_gpregret_at_reset = 0;

uint32_t nrf_power_resetreas_get(void) { return s_resetreas; }
void nrf_power_resetreas_clear(uint32_t m) { s_resetreas_cleared = m; s_resetreas &= ~m; }
void NVIC_SystemReset(void) { s_sys_reset_calls++; s_gpregret_at_reset = g_host_power.GPREGRET; }
nrf_fstorage_api_t nrf_fstorage_sd;
host_stub_state_t g_host;

typedef enum { OP_NONE, OP_ERASE, OP_WRITE } op_t;
typedef struct {
    ret_code_t submit_ret;   /* returned by nrf_fstorage_erase/write */
    ret_code_t result;       /* reported in the completion event */
    int complete_after;      /* wake-ups until completion; < 0 = never completes */
} op_plan_t;

static op_plan_t s_erase_plan, s_write_plan;
static nrf_fstorage_t const *s_fs;
static op_t s_cur = OP_NONE;
static int s_countdown = 0;
static int s_erase_calls, s_write_calls;
static uint8_t s_page[64];
static uint64_t s_last_feed_ms, s_max_feed_gap_ms;

static uint64_t now_ms(void) { return ((uint64_t)g_host_rtc1.COUNTER * 1000ULL) >> 15; }

ret_code_t nrf_fstorage_init(nrf_fstorage_t *p_fs, nrf_fstorage_api_t *p_api, void *p_param)
{ (void)p_api; (void)p_param; s_fs = p_fs; return NRF_SUCCESS; }

static ret_code_t submit(nrf_fstorage_t const *p_fs, op_t op, op_plan_t const *plan)
{
    if (s_cur != OP_NONE) return NRF_ERROR_BUSY;
    if (plan->submit_ret != NRF_SUCCESS) return plan->submit_ret;
    s_fs = p_fs;
    s_cur = op;
    s_countdown = plan->complete_after;
    return NRF_SUCCESS;
}

ret_code_t nrf_fstorage_erase(nrf_fstorage_t const *p_fs, uint32_t page_addr, uint32_t len, void *p_param)
{ (void)page_addr; (void)len; (void)p_param; s_erase_calls++; return submit(p_fs, OP_ERASE, &s_erase_plan); }

ret_code_t nrf_fstorage_write(nrf_fstorage_t const *p_fs, uint32_t dest, void const *p_src, uint32_t len, void *p_param)
{
    (void)dest; (void)p_param;
    s_write_calls++;
    ret_code_t rc = submit(p_fs, OP_WRITE, &s_write_plan);
    if (rc == NRF_SUCCESS && len <= sizeof(s_page)) memcpy(s_page, p_src, len);
    return rc;
}

bool nrf_fstorage_is_busy(nrf_fstorage_t const *p_fs) { (void)p_fs; return s_cur != OP_NONE; }

ret_code_t nrf_pwr_mgmt_init(void) { return NRF_SUCCESS; }
void nrf_pwr_mgmt_run(void)
{
    g_host_rtc1.COUNTER = (g_host_rtc1.COUNTER + 33U) & 0x00FFFFFFU;   /* ~1 ms */
    if (s_cur != OP_NONE && s_countdown >= 0 && --s_countdown < 0)
    {
        op_t done = s_cur;
        nrf_fstorage_evt_t evt;
        memset(&evt, 0, sizeof(evt));
        evt.id = (done == OP_ERASE) ? NRF_FSTORAGE_EVT_ERASE_RESULT : NRF_FSTORAGE_EVT_WRITE_RESULT;
        evt.result = (done == OP_ERASE) ? s_erase_plan.result : s_write_plan.result;
        s_cur = OP_NONE;                     /* nrf_fstorage_sd: state IDLE, then event_send() */
        if (s_fs && s_fs->evt_handler) s_fs->evt_handler(&evt);
    }
}

ret_code_t nrf_drv_wdt_init(nrf_drv_wdt_config_t const *p, void (*h)(void)) { (void)p; (void)h; return NRF_SUCCESS; }
ret_code_t nrf_drv_wdt_channel_alloc(nrf_drv_wdt_channel_id *p) { *p = 0; return NRF_SUCCESS; }
void nrf_drv_wdt_enable(void) {}
void nrf_drv_wdt_channel_feed(nrf_drv_wdt_channel_id id)
{
    (void)id;
    uint64_t t = now_ms();
    if (t - s_last_feed_ms > s_max_feed_gap_ms) s_max_feed_gap_ms = t - s_last_feed_ms;
    s_last_feed_ms = t;
}

uint32_t app_timer_init(void) { return NRF_SUCCESS; }
uint32_t app_timer_create(app_timer_id_t *p, int m, host_timer_cb_t h) { (void)p; (void)m; (void)h; return NRF_SUCCESS; }
uint32_t app_timer_start(app_timer_id_t t, uint32_t k, void *c) { (void)t; (void)k; (void)c; return NRF_SUCCESS; }
uint32_t app_timer_stop(app_timer_id_t t) { (void)t; return NRF_SUCCESS; }
void Kit_PrintBytes(const char *a, const char *b, const uint8_t *c, uint16_t d) { (void)a; (void)b; (void)c; (void)d; }

static void plan(op_plan_t *p, ret_code_t submit_ret, ret_code_t result, int after)
{ p->submit_ret = submit_ret; p->result = result; p->complete_after = after; }

static void reset(void)
{
    s_cur = OP_NONE; s_countdown = 0; s_erase_calls = 0; s_write_calls = 0;
    memset(s_page, 0, sizeof(s_page));
    s_last_feed_ms = now_ms(); s_max_feed_gap_ms = 0;
    plan(&s_erase_plan, NRF_SUCCESS, NRF_SUCCESS, 3);
    plan(&s_write_plan, NRF_SUCCESS, NRF_SUCCESS, 3);
}

#ifdef HOST_FLASH_WRITE_VOID
#define RET_IS(expected, call) ((call), true)   /* baseline Flash_Write() returned nothing */
#else
#define RET_IS(expected, call) ((call) == (expected))
#endif

int main(void)
{
    static const uint8_t data[8] = {1, 2, 3, 4, 5, 6, 7, 8};
    setvbuf(stdout, NULL, _IONBF, 0); /* keep output if a sanitizer aborts */
    printf("=== OrangeLink Pro ocp.c Flash_Write (production source) ===\n");
    Timer_Init();
    Flash_Init();

    reset();
    bool ok = RET_IS(true, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_erase_calls == 1 && s_write_calls == 1 && memcmp(s_page, data, sizeof(data)) == 0,
           "flash_write_erase_then_write_ok", "Normal erase+write did not complete successfully");

    reset();
    plan(&s_erase_plan, NRF_SUCCESS, NRF_ERROR_INTERNAL, 3);   /* erase reported as failed */
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_erase_calls == 1 && s_write_calls == 0,
           "flash_write_skips_write_after_failed_erase",
           "Flash_Write wrote into a page whose erase failed");

    reset();
    plan(&s_erase_plan, NRF_SUCCESS, NRF_SUCCESS, -1);         /* erase never completes */
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_write_calls == 0 && s_max_feed_gap_ms < 3000,
           "flash_write_erase_timeout_no_write_wdt_fed",
           "Erase timeout wrote anyway, reported success, or starved the WDT");

    /* The timed-out erase is still queued: the next call must not stack a new operation on it */
    int erase_before = s_erase_calls;
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_erase_calls == erase_before && s_write_calls == 0,
           "flash_write_refuses_while_previous_op_pending",
           "Flash_Write issued a new erase while a timed-out operation was still pending");

    reset();
    plan(&s_write_plan, NRF_SUCCESS, NRF_SUCCESS, -1);         /* write never completes */
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_write_calls == 1, "flash_write_write_timeout_reports_failure",
           "Write timeout was reported as success");

    reset();
    plan(&s_erase_plan, NRF_ERROR_INTERNAL, NRF_SUCCESS, 3);   /* erase not even accepted */
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok && s_write_calls == 0, "flash_write_erase_submit_error_no_write",
           "Rejected erase request still led to a write");

    reset();
    plan(&s_write_plan, NRF_SUCCESS, NRF_ERROR_INTERNAL, 3);   /* write reported as failed */
    ok = RET_IS(false, Flash_Write(0x26000, data, sizeof(data)));
    EXPECT(ok, "flash_write_failed_write_reports_failure", "Failed write was reported as success");

#ifndef HOST_FLASH_WRITE_VOID
    /* OtaBootGuard 3-strike early-boot rescue tests (pure-OTA anti-brick failsafe) */
    s_sys_reset_calls = 0; s_gpregret_at_reset = 0; g_host_power.GPREGRET = 0; s_resetreas_cleared = 0;
    s_resetreas = 0;                                         /* cold power-on */
    OtaBootGuard_EarlyCheck();
    EXPECT(s_sys_reset_calls == 0 && g_host_power.GPREGRET == 0,
           "ota_guard_cold_por_arms_cleanly", "Cold POR should not trigger DFU reset");

    /* 3 consecutive early-boot SREQ/DOG/LOCKUP resets (<5 s) -> DFU rescue (GPREGRET=0xB1) */
    s_resetreas = NRF_POWER_RESETREAS_SREQ_MASK;
    OtaBootGuard_EarlyCheck();                               /* strike 1 */
    s_resetreas = NRF_POWER_RESETREAS_DOG_MASK;
    OtaBootGuard_EarlyCheck();                               /* strike 2 */
    int resets_before_3 = s_sys_reset_calls;
    s_resetreas = NRF_POWER_RESETREAS_LOCKUP_MASK;
    OtaBootGuard_EarlyCheck();                               /* strike 3 -> rescue! */
    EXPECT(resets_before_3 == 0 && s_sys_reset_calls == 1 &&
           s_gpregret_at_reset == 0xB1UL &&
           (s_resetreas_cleared & NRF_POWER_RESETREAS_LOCKUP_MASK) != 0,
           "ota_guard_3_strikes_enters_dfu",
           "3 early-boot crashes did not write GPREGRET=0xB1 and reset to DFU");

    /* Healthy uptime (>5 s) disarms guard so runtime resets never force DFU */
    s_sys_reset_calls = 0; s_gpregret_at_reset = 0; g_host_power.GPREGRET = 0;
    for (int i = 0; i < 5; i++)
    {
        s_resetreas = NRF_POWER_RESETREAS_DOG_MASK;
        OtaBootGuard_EarlyCheck();
        OtaBootGuard_MarkHealthy();
    }
    EXPECT(s_sys_reset_calls == 0 && g_host_power.GPREGRET == 0,
           "ota_guard_healthy_runtime_never_forces_dfu",
           "Runtime resets after MarkHealthy() wrongly triggered DFU rescue");

    /* Explicit DFU Disarm clears pending strikes */
    s_sys_reset_calls = 0; g_host_power.GPREGRET = 0;
    s_resetreas = NRF_POWER_RESETREAS_SREQ_MASK;
    OtaBootGuard_EarlyCheck();                               /* strike 1 */
    OtaBootGuard_EarlyCheck();                               /* strike 2 */
    OtaBootGuard_Disarm();
    s_resetreas = NRF_POWER_RESETREAS_SREQ_MASK;
    OtaBootGuard_EarlyCheck();                               /* re-arms at strike 0 */
    EXPECT(s_sys_reset_calls == 0,
           "ota_guard_disarm_resets_strikes",
           "OtaBootGuard_Disarm() did not clear strike counter");

    /* Pin reset never increments early-boot strike counter */
    s_sys_reset_calls = 0; g_host_power.GPREGRET = 0;
    s_resetreas = NRF_POWER_RESETREAS_RESETPIN_MASK;
    for (int i = 0; i < 5; i++) OtaBootGuard_EarlyCheck();
    EXPECT(s_sys_reset_calls == 0,
           "ota_guard_pinreset_ignored",
           "RESETPIN wrongly incremented early-boot crash strikes");
#endif

    printf("=== ocp Flash Summary: %d failure(s) ===\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
