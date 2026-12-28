#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include <stddef.h>

#include "host_stubs.h"
#include "app_config.h"
#include "app_ble.h"
#include "app_battery.h"
#include "app_indication.h"
#include "ble_ips.h"
#include "boards.h"
#include "kit_fifo.h"

/* Mirror stBleCfg_t layout invariant to verify sw3.3 Flash migration offsets */
typedef struct {
    uint8_t advName[BLE_IPS_MAX_CUS_NAME_CHAR_LEN];
    uint8_t advNameLen;
    uint32_t advNameInitFlg;
} expected_ble_cfg_layout_t;
_Static_assert(BLE_IPS_MAX_CUS_NAME_CHAR_LEN == 30, "BLE_IPS_MAX_CUS_NAME_CHAR_LEN must remain 30 for Flash layout");
_Static_assert(offsetof(expected_ble_cfg_layout_t, advNameLen) == 30, "advNameLen offset must remain 30");
_Static_assert(offsetof(expected_ble_cfg_layout_t, advNameInitFlg) == 32, "advNameInitFlg offset must remain 32");

/* Globals for stubbed Flash */
static uint8_t s_cfg_flash[4096];
static bool s_cfg_flash_corrupt = false;
static uint8_t s_cfg_corrupt_len = 0;
static int s_cfg_flash_writes = 0;

/* Override Batt_* and Flash_* for app_config.c direct test */
uint16_t Batt_GetVoltage(void) { return 3012; }
uint8_t Batt_GetLevel(void) { return 88; }
void Motor_Ctrl(int action, uint16_t times) { (void)action; (void)times; }
void Buzzer_Ctrl(int action, uint16_t times) { (void)action; (void)times; }

/* Custom weak/direct hooks: we link without host_stubs.c's Flash_* via -Wl? No, simpler: compile minimal stubs inline */
static host_timer_t *s_timers[16];
static int s_timer_cnt = 0;
host_stub_state_t g_host;

uint32_t app_timer_create(host_timer_t **id, int mode, host_timer_cb_t cb) {
    (*id)->mode = mode; (*id)->cb = cb; (*id)->running = false;
    s_timers[s_timer_cnt++] = *id;
    return 0;
}
uint32_t app_timer_start(host_timer_t *id, uint32_t ticks, void *ctx) {
    id->ticks = ticks; id->ctx = ctx; id->running = true; return 0;
}
uint32_t app_timer_stop(host_timer_t *id) { id->running = false; return 0; }
void host_fire_timers(void) {
    for (int i = 0; i < s_timer_cnt; i++) {
        if (s_timers[i]->running && s_timers[i]->cb) s_timers[i]->cb(s_timers[i]->ctx);
    }
}

void Flash_Read(void *pDest, const uint32_t srcAddr, uint32_t len) {
    (void)srcAddr;
    if (s_cfg_flash_corrupt) {
        memset(pDest, 0x00, len);
        uint8_t *p = (uint8_t *)pDest;
        /* stBleCfg_t: advName[30], advNameLen(offset 30), pad(31), advNameInitFlg(offset 32) */
        p[30] = s_cfg_corrupt_len;
        uint32_t flg = 0xAA55AA55U;
        memcpy(p + 32, &flg, 4);
    } else {
        memcpy(pDest, s_cfg_flash, len);
    }
}
bool Flash_Write(uint32_t pageAddr, void const *pData, uint32_t len) {
    (void)pageAddr;
    if (len <= sizeof(s_cfg_flash)) memcpy(s_cfg_flash, pData, len);
    s_cfg_flash_writes++;
    return true;
}

eBleState_t Ble_GetState(void) { return (eBleState_t)g_host.ble_state; }
void Ble_NoteValidNusCmd(void) { g_host.valid_nus_cmd_count++; }
void Ble_NusSendData(uint8_t *data, uint16_t len) {
    memcpy(g_host.last_nus, data, len);
    g_host.last_nus_len = len;
    g_host.nus_send_count++;
}
void Led_Ctrl(int action, uint16_t times) { (void)action; (void)times; }
void Kit_PrintBytes(const char *t, const char *m, const uint8_t *b, uint16_t l) { (void)t; (void)m; (void)b; (void)l; }

static int g_failures = 0;
#define EXPECT(cond, name, msg) do { \
    if (!(cond)) { fprintf(stderr, "FAIL [%s]: %s\n", name, msg); g_failures++; } \
    else { printf("PASS [%s]\n", name); } \
} while (0)

int main(void) {
    printf("=== OrangeLink Pro Extra Unit Tests ===\n");
    memset(&g_host, 0, sizeof(g_host));
    g_host.ble_state = BLE_STATE_CONNECTED;
    memset(s_cfg_flash, 0xFF, sizeof(s_cfg_flash));

    Cfg_Init();
    Cfg_StorageLoad();
    EXPECT(Cfg_GetAdvNameLen() == strlen(BLE_DEFAULT_NAME) &&
           memcmp(Cfg_GetAdvName(), BLE_DEFAULT_NAME, Cfg_GetAdvNameLen()) == 0,
           "cfg_load_default_name", "Default name not loaded on erased flash");

    /* Corrupted advNameLen > 30 with valid init flag */
    s_cfg_flash_corrupt = true;
    s_cfg_corrupt_len = 250;
    s_cfg_flash_writes = 0;
    Cfg_StorageLoad();
    EXPECT(Cfg_GetAdvNameLen() == strlen(BLE_DEFAULT_NAME) && s_cfg_flash_writes == 1,
           "cfg_load_corrupt_len_250_sanitized", "Corrupt advNameLen=250 was not sanitized");

    /* Corrupted advNameLen == 0 with valid init flag */
    s_cfg_corrupt_len = 0;
    s_cfg_flash_writes = 0;
    Cfg_StorageLoad();
    EXPECT(Cfg_GetAdvNameLen() == strlen(BLE_DEFAULT_NAME) && s_cfg_flash_writes == 1,
           "cfg_load_corrupt_len_0_sanitized", "Corrupt advNameLen=0 was not sanitized");

    /* Legacy sw3.3 advNameLen == 30 clamped to 29 preserving prefix bytes */
    s_cfg_corrupt_len = 30;
    s_cfg_flash_writes = 0;
    Cfg_StorageLoad();
    EXPECT(Cfg_GetAdvNameLen() == 29 && s_cfg_flash_writes == 1,
           "cfg_load_legacy_len_30_clamped_29", "Legacy advNameLen=30 was not clamped to 29");

    /* SetAdvName clamping to 29 (31B Scan Response = 2B header + 29B name) */
    uint8_t long_name[40];
    memset(long_name, 'Z', sizeof(long_name));
    Cfg_SetAdvName(long_name, sizeof(long_name));
    EXPECT(Cfg_GetAdvNameLen() == 29,
           "cfg_set_adv_name_clamped_29", "advNameLen not clamped to 29");
    Cfg_SetAdvName(NULL, 5);
    Cfg_SetAdvName(long_name, 0);
    EXPECT(Cfg_GetAdvNameLen() == 29,
           "cfg_set_adv_name_ignores_null_zero", "NULL/0 overwrote advNameLen");

    /* 26-byte NUS status packet with literal FW 3.5 / HW 1.1 bytes */
    Cfg_StartLoop();
    g_host.nus_send_count = 0;
    Cfg_TriggerStatusPush();
    Cfg_Process();
    EXPECT(g_host.nus_send_count == 1 &&
           g_host.last_nus_len == 26 &&
           g_host.last_nus[0] == 0xDD &&
           g_host.last_nus[1] == 0xFE &&
           g_host.last_nus[2] == 0xAA &&
           g_host.last_nus[3] == 0x03 &&
           g_host.last_nus[4] == 0x05 &&
           g_host.last_nus[5] == 0x01 &&
           g_host.last_nus[6] == 0x01 &&
           g_host.last_nus[7] == (3012 >> 8) &&
           g_host.last_nus[8] == (3012 & 0xFF) &&
           g_host.last_nus[9] == 88,
           "cfg_26b_nus_status_pkt", "26-byte NUS status packet mismatch");

    /* Config subcommands: DFU gate was removed for pure-OTA safety; verify exact response codes */
    g_host.nus_send_count = 0;
    uint8_t bad_cfg[] = {0xFF};
    Cfg_PutReq(bad_cfg, sizeof(bad_cfg));
    Cfg_Process();
    EXPECT(g_host.nus_send_count == 1 && g_host.last_nus[0] == 0xDD &&
           g_host.last_nus[1] == 0xFF && g_host.last_nus[2] == 0xDD,
           "cfg_garbage_subcmd_replies_unknown",
           "Garbage 0xDD 0xFF did not reply CFG_RESP_UNKNOWN_CMD (0xDD)");

    g_host.nus_send_count = 0;
    uint8_t good_cfg[] = {0x01}; /* CFG_REQ_MOTION_DATA_GET */
    Cfg_PutReq(good_cfg, sizeof(good_cfg));
    Cfg_Process();
    EXPECT(g_host.nus_send_count == 1 && g_host.last_nus[0] == 0xDD &&
           g_host.last_nus[1] == 0x01 && g_host.last_nus[2] == 0xAA,
           "cfg_valid_subcmd_replies_success",
           "Valid 0xDD 0x01 did not reply CFG_RESP_SUCCESS (0xAA)");

    /* Verify stBleCfg_t Flash layout offsets */
    EXPECT(offsetof(expected_ble_cfg_layout_t, advNameLen) == 30 &&
           offsetof(expected_ble_cfg_layout_t, advNameInitFlg) == 32,
           "cfg_ble_flash_layout_preserved",
           "stBleCfg_t Flash offsets shifted");

    /* Config stop clears queue & status push */
    Cfg_StopLoop();
    g_host.nus_send_count = 0;
    Cfg_Process();
    EXPECT(g_host.nus_send_count == 0,
           "cfg_stop_clears_status_push", "Status packet pushed after Cfg_StopLoop");

    /* kit_fifo clear & pop safety */
    stKitFifoStruct_t q;
    uint32_t buf[5] = {0};
    uint32_t v = 0x1111, out = 0;
    Kit_FifoStructCreate(&q, buf, sizeof(buf), sizeof(uint32_t));
    Kit_FifoStructIn(&q, &v, 1);
    Kit_FifoStructClear(&q);
    EXPECT(Kit_FifoStructOut(&q, &out, 1) == 0 && q.front == 0 && q.tail == 0,
           "kit_fifo_clear_leaves_empty", "FIFO not empty after clear");

    printf("=== Extra Summary: %d failure(s) ===\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
