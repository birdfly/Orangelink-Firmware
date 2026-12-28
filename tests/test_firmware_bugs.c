#include <stdio.h>
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include <stdlib.h>
#include <unistd.h>
#include <signal.h>
#include <sys/wait.h>

#include "host_stubs.h"
#include "4b6b.h"
#include "manchester.h"
#include "kit_fifo.h"
#include "rf69.h"
#include "rf69_regisers.h"
#include "app_subg.h"
#include "app_aps.h"
#include "app_battery.h"
#include "app_factory.h"
#include "app_ble.h"
#include "motor.h"
#include "buzzer.h"
#include "boards.h"

static int g_failures = 0;

#define EXPECT(cond, name, msg) do { \
    if (!(cond)) { \
        printf("FAIL [%s]: %s\n", (name), (msg)); \
        g_failures++; \
    } else { \
        printf("PASS [%s]\n", (name)); \
    } \
} while (0)

static void pump_loops(void) {
#ifdef FW34_AFTER
    for (int i = 0; i < 4; i++) {
        Aps_Process();
        Fct_Process();
    }
#else
    for (int i = 0; i < 4; i++) {
        host_fire_timers();
    }
#endif
}

/* Run fn() in a child process with timeout_ms to detect infinite hangs cleanly. */
static bool runs_without_hang(void (*fn)(void), int timeout_ms) {
    pid_t pid = fork();
    if (pid < 0) return false;
    if (pid == 0) {
        fn();
        _exit(0);
    }
    int elapsed = 0;
    while (elapsed < timeout_ms) {
        int status = 0;
        pid_t r = waitpid(pid, &status, WNOHANG);
        if (r == pid) {
            return WIFEXITED(status) && WEXITSTATUS(status) == 0;
        }
        usleep(10000);
        elapsed += 10;
    }
    kill(pid, SIGKILL);
    waitpid(pid, NULL, 0);
    return false;
}

static void hang_fn_modeready(void) {
    host_reset();
    g_host.stuck_modeready = 1;
    Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_RX);
}

static void hang_fn_omnipod_tx_fifo(void) {
    host_reset();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    g_host.mock_time_ms = 300;
    g_host.tx_fifo_never_empty = 1;
    uint8_t pkt[4] = {0xAA, 0xBB, 0xCC, 0xDD};
    Subg_SendPkt(pkt, sizeof(pkt), 0, 0, 0);
}

static void test_issue3_cmd_update_reg_preempt(void) {
    host_reset();
    Aps_Init();
    Aps_StartLoop();

    /* Simulate active SPIM0 transfer when CMD_UPDATE_REG arrives */
    g_host.spi_active = 1;
    g_host.spi_calls_during_put = 0;
    g_host.ble_notify_count = 0;

    uint8_t cmd[] = {0x03, 0x06, 0x02, 0x20}; /* CMD_UPDATE_REG, reg=0x02, val=0x20 */
    Aps_PutCmd(cmd, sizeof(cmd), -50);

    EXPECT(g_host.spi_calls_during_put == 0 && g_host.ble_notify_count == 0,
           "issue3_cmd_update_reg_queued",
           "CMD_UPDATE_REG executed synchronously in Aps_PutCmd() instead of queuing");

    g_host.spi_active = 0;
    pump_loops();
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0xDD,
           "issue3_cmd_update_reg_thread_exec",
           "Queued CMD_UPDATE_REG did not complete with 0xDD in thread mode");
}

static void test_issue3_modeready_hang(void) {
    bool ok = runs_without_hang(hang_fn_modeready, 250);
    EXPECT(ok, "issue3_modeready_bounded_wait",
           "Rf69_SetMode hung forever when MODEREADY remained 0");
}

static void test_issue2_4b6b_odd_pad(void) {
    /* Independent hard-coded Minimed 4b6b vector for {0xA7}:
     * 0xA -> 0x2A (101010), 0x7 -> 0x16 (010110), pad -> 0x05 (0101)
     * Packed: 10101001 01100101 = {0xA9, 0x65} */
    const uint8_t src[1] = {0xA7};
    const uint8_t expected[2] = {0xA9, 0x65};
    uint8_t dst[4] = {0};
    uint16_t n = encode_4b6b(src, dst, 1);
    EXPECT(n == 2 && memcmp(dst, expected, 2) == 0,
           "issue2_4b6b_odd_pad_0x05",
           "encode_4b6b({0xA7}) did not produce independent vector {0xA9, 0x65}");
}

static void test_issue2_preserve_trailing_crc_zero(void) {
    host_reset();
    Aps_Init();
    Aps_StartLoop();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);

    /* Set software encoding = ENCRYPT_4B6B (2) */
    uint8_t enc[] = {0x02, 0x0B, 0x02};
    Aps_PutCmd(enc, sizeof(enc), -50);
    pump_loops();

    /* Send 4-byte Minimed packet ending with valid CRC8 == 0x00.
     * Independent hard-coded 4b6b encoding of {0xA7, 0x12, 0x34, 0x00}:
     *   0xA(101010) 0x7(010110) 0x1(110001) 0x2(110010) -> A9 6C 72
     *   0x3(100011) 0x4(110100) 0x0(010101) 0x0(010101) -> 8F 45 55 */
    uint8_t payload[4] = {0xA7, 0x12, 0x34, 0x00};
    const uint8_t expected_enc[6] = {0xA9, 0x6C, 0x72, 0x8F, 0x45, 0x55};
    const uint16_t expected_len = 6;

    uint8_t cmd[16] = {0};
    cmd[0] = (uint8_t)(1 + 6 + 4);
    cmd[1] = 0x04; /* CMD_SEND_PKT */
    cmd[2] = 0;    /* chan */
    cmd[3] = 0;    /* repeatCnt */
    cmd[4] = 0; cmd[5] = 0; /* repeatIntvl */
    cmd[6] = 0; cmd[7] = 0; /* preambleExtend */
    memcpy(cmd + 8, payload, 4);

    g_host.last_tx_len = 0;
    Aps_PutCmd(cmd, cmd[0] + 1, -50);
    pump_loops();

    /* Expected TX FIFO bytes: 6 encoded bytes + 1 trailing 0x00 byte = 7 bytes */
    EXPECT(g_host.last_tx_len == expected_len + 1 &&
           memcmp(g_host.last_tx, expected_enc, expected_len) == 0 &&
           g_host.last_tx[expected_len] == 0x00,
           "issue2_preserve_trailing_crc8_zero",
           "ENCRYPT_4B6B stripped valid trailing CRC8 == 0x00 byte or mismatched independent vector");
}

static void test_issue2_short_send_and_listen(void) {
    host_reset();
    Aps_Init();
    Aps_StartLoop();

    /* Short CMD_SEND_AND_LISTEN with only 5 param bytes (< 12 required) */
    uint8_t cmd[] = {0x06, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00};
    g_host.ble_notify_count = 0;
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();

    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble_len == 1 && g_host.last_ble[0] == 0x11,
           "issue2_short_cmd_send_and_listen_rejected",
           "Short CMD_SEND_AND_LISTEN (<12B) was not rejected with PARAM_ERROR (0x11)");
}

static void test_issue2_minimed_rx_zero_glitch(void) {
    host_reset();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    /* Push a single initial 0x00 noise glitch followed by nothing before timeout */
    uint8_t noise[1] = {0x00};
    host_push_rx(1, noise, 1);

    uint8_t rx[128] = {0};
    uint8_t rx_len = 0xAA; /* sentinel to verify cleared */
#ifdef FW34_AFTER
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 20, 0);
#else
    eSubgRxStatus_t st = Subg_GetPkt(rx, &rx_len, 20, 0);
#endif

    EXPECT(st == SUBG_RX_TIMEOUT && rx_len == 0,
           "issue2_minimed_rx_initial_zero_glitch",
           "minimed_rx returned false SUBG_RX_OK with 0 bytes on initial 0x00 noise glitch");
}

static void test_issue2_encode_pkt_len_wrap(void) {
    host_reset();
    Aps_Init();
    Aps_StartLoop();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);

    /* ENCRYPT_4B6B (2): 170 raw bytes -> 255 encoded bytes -> len+1 = 256 -> wraps uint8_t to 0! */
    uint8_t enc[] = {0x02, 0x0B, 0x02};
    Aps_PutCmd(enc, sizeof(enc), -50);
    pump_loops();

    uint8_t cmd[200];
    memset(cmd, 0x11, sizeof(cmd));
    uint16_t payload_len = 170;
    uint16_t param_len = 6 + payload_len; /* 176 */
    cmd[0] = (uint8_t)(1 + param_len);    /* 177 */
    cmd[1] = 0x04; /* CMD_SEND_PKT */
    cmd[2] = 0; cmd[3] = 0;
    cmd[4] = 0; cmd[5] = 0;
    cmd[6] = 0; cmd[7] = 0;

    g_host.ble_notify_count = 0;
    g_host.last_tx_len = 0;
    Aps_PutCmd(cmd, (uint16_t)(cmd[0] + 1), -50);
    pump_loops();

    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0x11 && g_host.last_tx_len == 0,
           "issue2_encode_pkt_len_255_wrap_rejected",
           "170-byte 4b6b packet (encoded 255, +1 wraps to 0) was not rejected with PARAM_ERROR (0x11)");
}

static void test_omnipod_tx_timecnt_and_fifo(void) {
    /* Part A: uint8_t timeCnt truncation when Timer_GetCnt() > 255 */
    host_reset();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    g_host.mock_time_ms = 300; /* > 255 triggers uint8_t truncation bug */
    uint8_t pkt[4] = {0x12, 0x34, 0x56, 0x78};
    uint64_t t0 = g_host.mock_time_ms;
    Subg_SendPkt(pkt, sizeof(pkt), 0, 0, 50);
    uint64_t elapsed = g_host.mock_time_ms - t0;

    EXPECT(elapsed >= 50 && elapsed < 200,
           "omnipod_tx_timecnt_no_truncation",
           "omnipod_tx skipped or stretched preambleExtendMs when Timer_GetCnt() > 255");

    /* Part B: stray semicolon infinite wait when FIFO never empties */
    bool ok = runs_without_hang(hang_fn_omnipod_tx_fifo, 250);
    EXPECT(ok, "omnipod_tx_fifo_empty_bounded_wait",
           "omnipod_tx hung forever waiting for FIFO empty (stray semicolon)");
}

static void test_ble_disconnect_clears_stale_cmd(void) {
    host_reset();
    Aps_Init();
    Aps_StartLoop();

    /* Enqueue CMD_GET_STATE (0x01) */
    uint8_t cmd[] = {0x01, 0x01};
    Aps_PutCmd(cmd, sizeof(cmd), -50);

    /* Simulate BLE disconnect before loop runs */
    g_host.ble_state = BLE_STATE_ADV;
    Aps_StopLoop();

    /* Reconnect and pump loop */
    g_host.ble_state = BLE_STATE_CONNECTED;
    g_host.ble_notify_count = 0;
    Aps_StartLoop();
    pump_loops();

    EXPECT(g_host.ble_notify_count == 0,
           "ble_disconnect_clears_stale_aps_cmd",
           "Stale pump command survived BLE disconnect and fired after reconnect");
}

static void test_battery_table_and_negative_saadc(void) {
    /* Part A: 2520 mV -> ADC ~ 551 -> 30% (voltageTable 2500/2550 inversion makes 30% unreachable) */
    host_reset();
    g_host.mock_saadc_value = 551; /* 551 * 3200 / 700 = 2519 mV */
    Batt_Init();
    uint8_t lvl = Batt_GetLevel();
    EXPECT(lvl == 30,
           "battery_voltage_table_30pct_reachable",
           "2519 mV did not map to 30% (voltageTable 2500/2550 inversion)");

    /* Part B: negative SAADC value must clamp to 0 */
    host_reset();
    g_host.mock_saadc_value = -20;
    Batt_Init();
    uint16_t v = Batt_GetVoltage();
    EXPECT(v == 0 && Batt_GetLevel() == 10,
           "battery_negative_saadc_clamped",
           "Negative SAADC sample wrapped voltage instead of clamping to 0");
}

static void test_factory_div_zero(void) {
    host_reset();
    g_host.mock_time_ms = 1; /* avoid unrelated omnipod_rx timeStart==0 infinite loop */
    Fct_Init();
    Fct_StartLoop();
    /* Send FCT_REQ_SUBG_TEST (0x06) with 0 RX replies -> successCnt == 0 */
    uint8_t cmd[] = {0x06};
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    EXPECT(g_host.nus_send_count == 1,
           "factory_subg_test_no_div_zero",
           "FCT_REQ_SUBG_TEST did not respond safely with successCnt == 0");
}

static void test_motor_buzzer_pwm0_arbitration(void) {
    host_reset();
    Motor_Init();
    Buzzer_Init();

    Motor_Ctrl(MTR_ACT_SERIAL_VIBRATE2, 0);
    EXPECT(g_host.pwm_active == 1 && g_host.pwm_last_pin == PWM_MOTOR_PIN,
           "motor_on_acquires_pwm0",
           "Motor did not acquire PWM0 on pin 30");

    /* Switch directly to buzzer while motor is active */
    Buzzer_Ctrl(BUZ_ACT_SERIAL_RING, 1);
    EXPECT(g_host.pwm_active == 1 && g_host.pwm_last_pin == PWM_BUZZER_PIN &&
           g_host.gpio_pin_state[PWM_MOTOR_PIN] == 0,
           "buzzer_preempts_motor_pwm0",
           "Buzzer failed to stop motor/reconfigure PWM0 to pin 28 (PWM0 collision)");

    /* Advance/fire active timers: motor timer MUST have been stopped when buzzer took PWM0 */
    host_fire_timers();
    EXPECT(g_host.pwm_last_pin == PWM_BUZZER_PIN,
           "buzzer_motor_timer_stopped_no_collision",
           "Motor timer remained armed after buzzer took PWM0 (shared PWM0 collision)");
}

#ifdef FW34_AFTER
extern void __aeabi_uldivmod_helper(uint64_t num, uint64_t den, uint64_t *p_out);

static void test_rx_continuous_zero_noise_times_out(void) {
    /* Minimed */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    g_host.continuous_rx_zero = 1;
    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 250, 0);
    EXPECT(st == SUBG_RX_TIMEOUT && rx_len == 0 && g_host.mock_time_ms >= 250 && g_host.mock_time_ms < 2000,
           "minimed_rx_continuous_zero_noise_times_out",
           "Minimed RX did not obey timeout under continuous 0x00 noise");

    /* Omnipod */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    g_host.continuous_rx_zero = 1;
    rx_len = 0;
    st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 250, 0);
    EXPECT(st == SUBG_RX_TIMEOUT && rx_len == 0 && g_host.mock_time_ms >= 250 && g_host.mock_time_ms < 2000,
           "omnipod_rx_continuous_zero_noise_times_out",
           "Omnipod RX did not obey timeout under continuous 0x00 noise");
}

static void test_rx_stuck_modeready_aborts_immediately(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    g_host.stuck_modeready = 1;
    g_host.mock_time_ms = 0;
    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 10000, 0);
    EXPECT(st == SUBG_RX_INT && rx_len == 0,
           "rx_stuck_modeready_aborts_early",
           "RX did not abort promptly when Rf69_SetMode timed out on MODEREADY");
}

static void test_omnipod_tx_long_preamble_feeds_wdt(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    uint8_t payload[] = {0xAA, 0xBB, 0xCC, 0xDD};
    Subg_SendPkt(payload, sizeof(payload), 0, 0, 4000);
    EXPECT(g_host.wdt_feed_count >= 3 && g_host.max_wdt_gap_ms < 3000,
           "omnipod_tx_long_preamble_feeds_wdt",
           "Long Omnipod preamble did not feed WDT before 3000 ms reload");
}

static void test_get_pkt_60s_slices_no_wdt_starvation(void) {
    host_reset();
    Subg_Init();
    Aps_Init();
    Aps_StartLoop();
    /* CMD_GET_PKT (0x03), channel=0, timeout=0 (defaults to 60000 ms) */
    uint8_t cmd[] = {0x06, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();
    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.ble_notify_count == 1 &&
           g_host.last_ble[0] == 0xAA &&
           g_host.mock_time_ms >= 60000 &&
           g_host.max_wdt_gap_ms < 3000 &&
           final_gap < 3000,
           "get_pkt_60s_slices_no_wdt_starvation",
           "60s CMD_GET_PKT starved WDT (would reset hardware at ~18s)");
}

static void test_freq_dirty_applied_before_tx_len_check(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Aps_Init();
    Aps_StartLoop();
    /* Set 4b6b encoding (CMD_SET_SW_ENCODING = 0x0B, ENCRYPT_4B6B = 0x02) */
    uint8_t enc[] = {0x02, 0x0B, 0x02};
    Aps_PutCmd(enc, sizeof(enc), -50);
    pump_loops();
    /* Switch freq high/mid regs 0x09/0x0A to 433.92 MHz (0x12, 0x14, default 0x83) */
    uint8_t r9[] = {0x03, 0x06, 0x09, 0x12};
    uint8_t rA[] = {0x03, 0x06, 0x0A, 0x14};
    Aps_PutCmd(r9, sizeof(r9), -50);
    Aps_PutCmd(rA, sizeof(rA), -50);
    pump_loops();
    /* Send CMD_SEND_PKT with 169 raw bytes (legal for Minimed 4b6b, ILLEGAL for Omnipod 4b6b max 168!) */
    uint8_t pkt[2 + 6 + 169];
    pkt[0] = (uint8_t)(1 + 6 + 169);
    pkt[1] = 0x04; /* CMD_SEND_PKT */
    pkt[2] = 0;    /* channel */
    pkt[3] = 0;    /* repeatCnt */
    pkt[4] = 0; pkt[5] = 0; /* repeatIntvl */
    pkt[6] = 0; pkt[7] = 0; /* preambleExt */
    memset(&pkt[8], 0x55, 169);
    g_host.ble_notify_count = 0;
    Aps_PutCmd(pkt, sizeof(pkt), -50);
    pump_loops();
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0x11 && Subg_GetMode() == SUBG_MODE_OMNIPOD,
           "freq_dirty_applied_before_tx_len_check",
           "Dirty freq switch to Omnipod was not applied before validate_raw_tx_len");
}

static void test_uldivmod_helper_boundaries(void) {
    uint64_t out[2];
    __aeabi_uldivmod_helper(0, 1, out);
    EXPECT(out[0] == 0 && out[1] == 0, "uldivmod_0_div_1", "0/1 failed");
    __aeabi_uldivmod_helper(12345, 0, out);
    EXPECT(out[0] == 0 && out[1] == 0, "uldivmod_div_by_0", "div by 0 failed");
    __aeabi_uldivmod_helper(UINT64_MAX, 3, out);
    EXPECT(out[0] == (UINT64_MAX / 3ULL) && out[1] == (UINT64_MAX % 3ULL),
           "uldivmod_uint64_max", "UINT64_MAX/3 failed");
    uint64_t num = ((uint64_t)916000000ULL << 19) + 16000000ULL;
    __aeabi_uldivmod_helper(num, 32000000ULL, out);
    EXPECT(out[0] == 15007744ULL && out[1] == 16000000ULL,
           "uldivmod_rf69_916mhz", "RF69 916MHz FRF division failed");
}

static void test_subg_get_pkt_maxlen_no_overflow(void) {
    uint8_t payload[20];
    memset(payload, 0x55, sizeof(payload));

    /* Minimed with maxLen = 6 (app_factory scenario) */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    memcpy(g_host.pending_rx_on_mode[1], payload, sizeof(payload));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(payload);
    uint8_t buf[7];
    memset(buf, 0xCC, sizeof(buf));
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(buf, 6, &rx_len, 100, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 6 && buf[6] == 0xCC,
           "subg_get_pkt_minimed_maxlen_6_no_overflow",
           "Minimed Subg_GetPkt wrote past maxLen=6");

    /* Omnipod with maxLen = 6 (app_factory scenario) */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    memcpy(g_host.pending_rx_on_mode[0], payload, sizeof(payload));
    g_host.pending_rx_on_mode_len[0] = (int)sizeof(payload);
    memset(buf, 0xCC, sizeof(buf));
    rx_len = 0;
    st = Subg_GetPkt(buf, 6, &rx_len, 100, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 6 && buf[6] == 0xCC,
           "subg_get_pkt_omnipod_maxlen_6_no_overflow",
           "Omnipod Subg_GetPkt wrote past maxLen=6");

    /* maxLen == 0 and NULL buffer rejected */
    rx_len = 0xAA;
    EXPECT(Subg_GetPkt(buf, 0, &rx_len, 100, 0) == SUBG_RX_INT && rx_len == 0 &&
           Subg_GetPkt(NULL, 6, &rx_len, 100, 0) == SUBG_RX_INT,
           "subg_get_pkt_zero_null_rejected",
           "Subg_GetPkt did not reject maxLen=0 or NULL buffer");
}

static void test_listen_and_decode_continuous_noise_feeds_wdt(void) {
    /* Simulate continuous undecodable 4b6b noise every 400 ms over a 5000 ms CMD_GET_PKT */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Aps_Init();
    Aps_StartLoop();

    /* Set ENCRYPT_4B6B (0x02) so 0xFF 0xFF 0xFF 0xFF decodes to 0 */
    uint8_t enc[] = {0x02, 0x0B, 0x02};
    Aps_PutCmd(enc, sizeof(enc), -50);
    pump_loops();

    g_host.mock_time_ms = 0;
    g_host.last_wdt_time_ms = 0;
    g_host.max_wdt_gap_ms = 0;
    g_host.wdt_feed_count = 0;
    g_host.continuous_noise_burst = 1;
    g_host.noise_burst_interval_ms = 400;
    g_host.noise_burst_countdown_ms = 400;
    g_host.ble_notify_count = 0;

    /* CMD_GET_PKT (0x03), chan=0, timeout=5000 ms (0x00001388) */
    uint8_t cmd[] = {0x06, 0x03, 0x00, 0x00, 0x00, 0x13, 0x88};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();

    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.ble_notify_count == 1 &&
           g_host.last_ble[0] == 0xAA &&
           g_host.mock_time_ms >= 5000 &&
           g_host.wdt_feed_count >= 3 &&
           g_host.max_wdt_gap_ms < 3000 &&
           final_gap < 3000,
           "listen_and_decode_noise_5s_feeds_wdt",
           "Continuous undecodable noise every 400ms over 5s starved WDT");
}

static void test_decode_manchester_invalid_returns_zero(void) {
    /* Independent hard-coded valid Manchester byte for 0xA5 (ONE=01, ZERO=10):
     *   hi nibble 0xA (1010) -> 01 10 01 10 = 0x66
     *   lo nibble 0x5 (0101) -> 10 01 10 01 = 0x99
     * Followed by invalid 0x00, 0x00 symbols. */
    const uint8_t bad_stream[4] = { 0x66, 0x99, 0x00, 0x00 };
    uint8_t dst[4] = {0};
    uint16_t n = decode_manchester(bad_stream, dst, sizeof(bad_stream));
    EXPECT(n == 0,
           "decode_manchester_invalid_symbol_returns_0",
           "decode_manchester returned partial length instead of 0 on invalid symbol");
}

static void test_pwm0_owner_none_does_not_kill_other(void) {
    host_reset();
    Motor_Init();
    Buzzer_Init();

    Motor_Ctrl(MTR_ACT_LONG_VIBRATE, 1);
    EXPECT(pwmOwner == PWM_OWNER_MOTOR && g_host.pwm_active == 1 && g_host.pwm_last_pin == PWM_MOTOR_PIN,
           "pwm0_motor_takes_ownership",
           "Motor did not claim PWM_OWNER_MOTOR");

    /* Buzzer_Ctrl(BUZ_ACT_NONE, 0) must NOT kill active motor PWM0 */
    Buzzer_Ctrl(BUZ_ACT_NONE, 0);
    EXPECT(pwmOwner == PWM_OWNER_MOTOR && g_host.pwm_active == 1 && g_host.pwm_last_pin == PWM_MOTOR_PIN,
           "pwm0_buzzer_none_preserves_motor",
           "Buzzer_Ctrl(BUZ_ACT_NONE) stopped active motor PWM0");

    /* Switch to buzzer, then Motor_Ctrl(MTR_ACT_NONE, 0) must NOT kill active buzzer PWM0 */
    Buzzer_Ctrl(BUZ_ACT_LONG_RING, 1);
    Motor_Ctrl(MTR_ACT_NONE, 0);
    EXPECT(pwmOwner == PWM_OWNER_BUZZER && g_host.pwm_active == 1 && g_host.pwm_last_pin == PWM_BUZZER_PIN,
           "pwm0_motor_none_preserves_buzzer",
           "Motor_Ctrl(MTR_ACT_NONE) stopped active buzzer PWM0");
}

static void test_send_and_listen_retries_feed_wdt(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Aps_Init();
    Aps_StartLoop();

    g_host.mock_time_ms = 0;
    g_host.last_wdt_time_ms = 0;
    g_host.max_wdt_gap_ms = 0;
    g_host.wdt_feed_count = 0;
    g_host.ble_notify_count = 0;

    /* CMD_SEND_AND_LISTEN (0x05): chan=0, repeat=0, intvl=0, listenChan=0, timeout=800ms (0x0320), retry=5, pre=0, payload=4B */
    uint8_t cmd[] = {0x11, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x20, 0x05, 0x00, 0x00, 0xA7, 0x12, 0x34, 0x56};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();

    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.ble_notify_count == 1 &&
           g_host.last_ble[0] == 0xAA &&
           g_host.mock_time_ms >= 4800 &&
           g_host.max_wdt_gap_ms < 3000 &&
           final_gap < 3000,
           "send_and_listen_retries_feed_wdt",
           "CMD_SEND_AND_LISTEN with <1000ms retries starved WDT");
}

static void test_sync_freq_reg_exact_defaults(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Aps_Init();
    Aps_StartLoop();

    /* Switch to WWL via CMD_UPDATE_REG(0x0C, 0x59) */
    uint8_t wwl_cmd[] = {0x03, 0x06, 0x0C, 0x59};
    Aps_PutCmd(wwl_cmd, sizeof(wwl_cmd), -50);
    pump_loops();

    /* Read back 0x09, 0x0A, 0x0B: must equal exact CC111x eq of RF69_868 = {0x24, 0x2E, 0x66} */
    uint8_t got[3] = {0};
    for (int i = 0; i < 3; i++) {
        g_host.ble_notify_count = 0;
        uint8_t rd[] = {0x02, 0x09, (uint8_t)(0x09 + i)}; /* CMD_READ_REG */
        Aps_PutCmd(rd, sizeof(rd), -50);
        pump_loops();
        got[i] = (g_host.last_ble_len == 2 && g_host.last_ble[0] == 0xDD) ? g_host.last_ble[1] : 0xFF;
    }
    const uint8_t exp_wwl[3] = {0x24, 0x2E, 0x66};
    EXPECT(memcmp(got, exp_wwl, 3) == 0,
           "sync_freq_reg_wwl_exact_0x242E66",
           "WWL subgFreqReg mismatch against exact RF69_868 CC111x value {0x24,0x2E,0x66}");

    /* Reset radio config in NAS mode: must equal exact CC111x eq of RF69_916 = {0x26, 0x30, 0x83} */
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    uint8_t rst[] = {0x01, 0x0D}; /* CMD_RESET_RADIO_CFG */
    Aps_PutCmd(rst, sizeof(rst), -50);
    pump_loops();
    for (int i = 0; i < 3; i++) {
        g_host.ble_notify_count = 0;
        uint8_t rd[] = {0x02, 0x09, (uint8_t)(0x09 + i)};
        Aps_PutCmd(rd, sizeof(rd), -50);
        pump_loops();
        got[i] = (g_host.last_ble_len == 2 && g_host.last_ble[0] == 0xDD) ? g_host.last_ble[1] : 0xFF;
    }
    const uint8_t exp_nas[3] = {0x26, 0x30, 0x83};
    EXPECT(memcmp(got, exp_nas, 3) == 0,
           "sync_freq_reg_nas_exact_0x263083",
           "NAS subgFreqReg mismatch against exact RF69_916 CC111x value {0x26,0x30,0x83}");

    /* Reset radio config in OMNIPOD mode: must equal exact CC111x eq of RF69_434 = {0x12, 0x14, 0x83} */
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Aps_PutCmd(rst, sizeof(rst), -50);
    pump_loops();
    for (int i = 0; i < 3; i++) {
        g_host.ble_notify_count = 0;
        uint8_t rd[] = {0x02, 0x09, (uint8_t)(0x09 + i)};
        Aps_PutCmd(rd, sizeof(rd), -50);
        pump_loops();
        got[i] = (g_host.last_ble_len == 2 && g_host.last_ble[0] == 0xDD) ? g_host.last_ble[1] : 0xFF;
    }
    const uint8_t exp_pod[3] = {0x12, 0x14, 0x83};
    EXPECT(memcmp(got, exp_pod, 3) == 0,
           "sync_freq_reg_omnipod_exact_0x121483",
           "OMNIPOD subgFreqReg mismatch against exact RF69_434 CC111x value {0x12,0x14,0x83}");
}

static void test_subg_recover_rf_restores_freq(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_SetFreq(916600000U);
    uint32_t target_frf = (uint32_t)((((uint64_t)916600000ULL << 19) + 16000000ULL) / 32000000ULL);
    uint32_t initial_frf = ((uint32_t)g_host.rf_regs[1][0x07] << 16) |
                           ((uint32_t)g_host.rf_regs[1][0x08] << 8) |
                           (uint32_t)g_host.rf_regs[1][0x09];

    /* Trigger MODEREADY failure so s_recovery_needed becomes true */
    g_host.stuck_modeready = 1;
    Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_STANDBY);
    /* Allow recovery to succeed on Subg_GetPkt exit */
    g_host.stuck_modeready = 0;
    Subg_ClrIntFlg();
    uint8_t rx[16] = {0};
    uint8_t rx_len = 0;
    (void)Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 20, 0);

    uint32_t after_frf = ((uint32_t)g_host.rf_regs[1][0x07] << 16) |
                         ((uint32_t)g_host.rf_regs[1][0x08] << 8) |
                         (uint32_t)g_host.rf_regs[1][0x09];
    EXPECT(initial_frf == target_frf && after_frf == target_frf,
           "subg_recover_rf_restores_custom_freq",
           "subg_recover_rf() did not restore custom 916.600MHz FRF after MODEREADY recovery");
}

static void test_factory_subg_test_feeds_wdt(void) {
    host_reset();
    Subg_Init();
    Fct_Init();
    Fct_StartLoop();
    g_host.mock_time_ms = 0;
    g_host.last_wdt_time_ms = 0;
    g_host.max_wdt_gap_ms = 0;
    g_host.wdt_feed_count = 0;
    uint8_t cmd[] = {0x06};
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.nus_send_count == 1 &&
           g_host.wdt_feed_count >= 1 &&
           g_host.max_wdt_gap_ms < 3000 &&
           final_gap < 3000,
           "factory_subg_test_feeds_wdt",
           "9-round factory subg test starved WDT");
}

/* ===================== Round 3 (blind-audit remediation) =====================
 * These use only interfaces that also exist at 0ac74de so the same file proves fail-before. */

static uint32_t frf_regs(int dev) {
    return ((uint32_t)g_host.rf_regs[dev][0x07] << 16) | ((uint32_t)g_host.rf_regs[dev][0x08] << 8) |
           (uint32_t)g_host.rf_regs[dev][0x09];
}
/* Independent expectation: CC111x FREQ = FXOSC(24 MHz) * reg / 2^16; RFM69 FRF = f * 2^19 / 32 MHz (rounded). */
static uint32_t expect_frf_from_cc111x(uint32_t reg24) {
    uint64_t hz = ((uint64_t)reg24 * 24000000ULL) >> 16;
    return (uint32_t)(((hz << 19) + 16000000ULL) / 32000000ULL);
}
static void aps_fresh(eSubgMode_t mode) {
    host_reset();
    Subg_Init();
    Subg_SetMode(mode);
    Aps_Init();
    Aps_StartLoop();
    uint8_t rst[] = {0x01, 0x0D}; /* CMD_RESET_RADIO_CFG: encoding NONE, preamble 0, pkt_len 0 */
    Aps_PutCmd(rst, sizeof(rst), -50);
    pump_loops();
    g_host.ble_notify_count = 0;
    g_host.last_tx_len = 0;
}
static void read_freq_regs(uint8_t out[3]) {
    for (int i = 0; i < 3; i++) {
        uint8_t rd[] = {0x02, 0x09, (uint8_t)(0x09 + i)};
        Aps_PutCmd(rd, sizeof(rd), -50);
        pump_loops();
        out[i] = (g_host.last_ble_len == 2 && g_host.last_ble[0] == 0xDD) ? g_host.last_ble[1] : 0xFF;
    }
}

static void test_aaps_freq0_first_then_mdmcfg4_keeps_868(void) {
    /* AAPS order: FREQ0 (0x0B), FREQ1 (0x0A), FREQ2 (0x09), then MDMCFG4 (0x0C) = 0x59.
     * 868.250 MHz = CC111x 0x242D55. FREQ0 lands first on stale NAS FREQ1/2 (still a valid
     * 916 MHz value), FREQ1/FREQ2 only mark dirty, then 0x0C switches to WWL. */
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    uint8_t w0[] = {0x03, 0x06, 0x0B, 0x55};
    uint8_t w1[] = {0x03, 0x06, 0x0A, 0x2D};
    uint8_t w2[] = {0x03, 0x06, 0x09, 0x24};
    uint8_t m4[] = {0x03, 0x06, 0x0C, 0x59};
    Aps_PutCmd(w0, sizeof(w0), -50); pump_loops();
    Aps_PutCmd(w1, sizeof(w1), -50); pump_loops();
    Aps_PutCmd(w2, sizeof(w2), -50); pump_loops();
    Aps_PutCmd(m4, sizeof(m4), -50); pump_loops();
    uint8_t got[3];
    read_freq_regs(got);
    const uint8_t exp[3] = {0x24, 0x2D, 0x55};
    EXPECT(Subg_GetMode() == SUBG_MODE_MINIMED_WWL && memcmp(got, exp, 3) == 0 &&
           frf_regs(1) == expect_frf_from_cc111x(0x242D55),
           "aaps_freq0_first_then_mdmcfg4_0x59_keeps_868250",
           "0x0C=0x59 discarded the pending 868.250 MHz written by AAPS before it");
}

static void test_freq2_first_then_mdmcfg4_keeps_868(void) {
    /* Loop-like order 0x09, 0x0A, 0x0B then 0x0C=0x59 (already worked; regression guard) */
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    uint8_t w2[] = {0x03, 0x06, 0x09, 0x24};
    uint8_t w1[] = {0x03, 0x06, 0x0A, 0x2D};
    uint8_t w0[] = {0x03, 0x06, 0x0B, 0x55};
    uint8_t m4[] = {0x03, 0x06, 0x0C, 0x59};
    Aps_PutCmd(w2, sizeof(w2), -50); pump_loops();
    Aps_PutCmd(w1, sizeof(w1), -50); pump_loops();
    Aps_PutCmd(w0, sizeof(w0), -50); pump_loops();
    Aps_PutCmd(m4, sizeof(m4), -50); pump_loops();
    uint8_t got[3];
    read_freq_regs(got);
    const uint8_t exp[3] = {0x24, 0x2D, 0x55};
    EXPECT(Subg_GetMode() == SUBG_MODE_MINIMED_WWL && memcmp(got, exp, 3) == 0 &&
           frf_regs(1) == expect_frf_from_cc111x(0x242D55),
           "freq2_first_then_mdmcfg4_0x59_keeps_868250",
           "0x09/0x0A/0x0B then 0x0C=0x59 lost the 868.250 MHz frequency");
}

static void test_boot_freq_regs_match_boot_mode(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Aps_Init();
    Aps_StartLoop();
    uint8_t got[3];
    read_freq_regs(got);
    const uint8_t exp_nas[3] = {0x26, 0x30, 0x83};
    EXPECT(memcmp(got, exp_nas, 3) == 0,
           "boot_freq_regs_match_nas_mode",
           "CMD_READ_REG after boot reported 433 MHz registers while the radio runs NAS 916 MHz");
}

static void send_pkt_cmd(uint8_t repeat, uint16_t intvl, uint16_t pre) {
    uint8_t cmd[] = {0x0B, 0x04, 0x00, repeat, (uint8_t)(intvl >> 8), (uint8_t)intvl,
                     (uint8_t)(pre >> 8), (uint8_t)pre, 0xA7, 0x12, 0x34, 0x56};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();
}

static void test_send_pkt_disconnect_mid_tx_replies_bb(void) {
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    g_host.mock_time_ms = 1000;
    g_host.disconnect_at_ms = 1150;           /* link lost during the 5 x 100 ms repeat sequence */
    send_pkt_cmd(5, 100, 0);
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble_len == 1 && g_host.last_ble[0] == 0xBB,
           "send_pkt_interrupted_replies_0xBB",
           "CMD_SEND_PKT cut short by a disconnect still answered 0xDD");
}

static void test_send_pkt_modeready_failure_replies_rf_error(void) {
    /* Standard RFSpy 0xCC (zero-data): iOS RileyLinkBLEKit parses .zeroData immediately
     * (unknown 0x33 would hang until timeout -> commandsBlocked), AAPS parses ZeroData,
     * and Omnipod ackUntilQuiet does not treat it as rxTimeout/ACK (unlike 0xAA). */
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    g_host.stuck_modeready = 1;
    send_pkt_cmd(0, 0, 0);
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble_len == 1 && g_host.last_ble[0] == 0xCC,
           "send_pkt_modeready_failure_replies_0xCC",
           "CMD_SEND_PKT with the radio stuck (MODEREADY) did not reply standard RFSpy 0xCC");
}

static void test_send_and_listen_tx_failure_skips_listen(void) {
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    g_host.stuck_modeready = 1;
    g_host.mock_time_ms = 0;
    /* timeout 5000 ms, retry 2 */
    uint8_t cmd[] = {0x11, 0x05, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x13, 0x88, 0x02, 0x00, 0x00, 0xA7, 0x12, 0x34, 0x56};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0xCC && g_host.mock_time_ms < 1000,
           "send_and_listen_tx_failure_replies_0xCC",
           "CMD_SEND_AND_LISTEN did not reply standard RFSpy 0xCC immediately on TX failure");
}

static void test_tx_over_budget_rejected(void) {
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    send_pkt_cmd(255, 200, 0);                /* 255 x 200 ms = 51 s of requested waits */
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0x11 && g_host.last_tx_len == 0,
           "send_pkt_over_tx_budget_rejected_0x11",
           "51 s repeat sequence was transmitted (WDT would reset after the 15 s feed ceiling)");
}

static void test_tx_20s_sequence_feeds_wdt(void) {
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    g_host.mock_time_ms = 0; g_host.last_wdt_time_ms = 0; g_host.max_wdt_gap_ms = 0;
    send_pkt_cmd(100, 200, 0);                /* 99 intervals x 200 ms = 19.8 s, legal */
    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0xDD &&
           g_host.mock_time_ms >= 19800 && g_host.max_wdt_gap_ms < 3000 && final_gap < 3000,
           "send_pkt_20s_sequence_feeds_wdt",
           "Legal 19.8 s repeat sequence starved the 3 s WDT");
}

static void test_tx_runtime_ceiling_aborts_before_wdt(void) {
    /* Omnipod: waits = 1 x 1999 + 2 x 14000 = 29999 ms (< 30 s, accepted); airtime pushes the
     * sequence past the ceiling, which must abort cleanly (0x11) while the WDT is still fed. */
    aps_fresh(SUBG_MODE_OMNIPOD);
    g_host.mock_time_ms = 0; g_host.last_wdt_time_ms = 0; g_host.max_wdt_gap_ms = 0;
    send_pkt_cmd(1, 1999, 14000);
    uint64_t final_gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble[0] == 0x11 &&
           g_host.mock_time_ms >= 30000 && g_host.mock_time_ms < 31000 &&
           g_host.max_wdt_gap_ms < 3000 && final_gap < 3000,
           "tx_runtime_ceiling_aborts_with_wdt_fed",
           "TX past the per-command ceiling was not aborted cleanly with the WDT fed");
}

static void test_rx_leading_noise_restarts_engine(void) {
    /* Minimed: false sync delivers 0x00 first; the real packet only arrives after re-arming RX */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    g_host.pending_rx_on_mode[1][0] = 0x00;
    g_host.pending_rx_on_mode_len[1] = 1;
    const uint8_t pkt[] = {0xA7, 0x12, 0x34, 0x00};
    memcpy(g_host.pending_rx_after_restart[1], pkt, sizeof(pkt));
    g_host.pending_rx_after_restart_len[1] = (int)sizeof(pkt);
    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 3 && memcmp(rx, pkt, 3) == 0 && g_host.rx_mode_entries[1] >= 2,
           "minimed_rx_leading_noise_restarts_rx",
           "Minimed RX only cleared the FIFO after leading noise and stayed deaf");

    /* Omnipod: 0xFF (invalid Manchester) noise first */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    g_host.pending_rx_on_mode[0][0] = 0xFF;
    g_host.pending_rx_on_mode_len[0] = 1;
    const uint8_t pod[] = {0x65, 0x9A, 0x56, 0x00};
    memcpy(g_host.pending_rx_after_restart[0], pod, sizeof(pod));
    g_host.pending_rx_after_restart_len[0] = (int)sizeof(pod);
    rx_len = 0;
    st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 3 && memcmp(rx, pod, 3) == 0 && g_host.rx_mode_entries[0] >= 2,
           "omnipod_rx_leading_noise_restarts_rx",
           "Omnipod RX only cleared the FIFO after leading noise and stayed deaf");
}

static void test_rx_trailing_glitch_keeps_listening(void) {
    /* A lone end-of-packet glitch (0x80) must not end the listen with a premature 0xAA */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    const uint8_t glitch[] = {0x80, 0x00};
    memcpy(g_host.pending_rx_on_mode[1], glitch, sizeof(glitch));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(glitch);
    const uint8_t pkt[] = {0xA7, 0x12, 0x00};
    memcpy(g_host.pending_rx_after_restart[1], pkt, sizeof(pkt));
    g_host.pending_rx_after_restart_len[1] = (int)sizeof(pkt);
    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 2 && rx[0] == 0xA7 && rx[1] == 0x12,
           "minimed_rx_trailing_glitch_then_packet",
           "Glitch-only packet ended the listen before the real packet arrived");

    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    g_host.mock_time_ms = 100;
    memcpy(g_host.pending_rx_on_mode[1], glitch, sizeof(glitch));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(glitch);
    rx_len = 0;
    st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 400, 0);
    EXPECT(st == SUBG_RX_TIMEOUT && rx_len == 0 && g_host.mock_time_ms >= 500,
           "minimed_rx_trailing_glitch_waits_full_timeout",
           "Glitch-only packet returned timeout before the requested 400 ms had elapsed");
}

static void test_get_statistics_reports_uptime(void) {
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    g_host.mock_time_ms = 123456;             /* 0x0001E240 ms */
    uint8_t cmd[] = {0x01, 0x0E};
    Aps_PutCmd(cmd, sizeof(cmd), -50);
    pump_loops();
    EXPECT(g_host.ble_notify_count == 1 && g_host.last_ble_len == 1 + 20 && g_host.last_ble[0] == 0xDD &&
           g_host.last_ble[1] == 0x00 && g_host.last_ble[2] == 0x01 &&
           g_host.last_ble[3] == 0xE2 && g_host.last_ble[4] == 0x40,
           "get_statistics_uptime_is_timer_ms",
           "CMD_GET_STATISTICS updTime is not the Timer_GetCnt() uptime in ms (big endian)");
}

static void test_factory_subtest_restores_rf(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_SetFreq(916600000U);
    Aps_Init();
    uint32_t frf_before = frf_regs(1);
    Fct_Init();
    Fct_StartLoop();
    uint8_t cmd[] = {0x06};
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    bool full_ok = (Subg_GetMode() == SUBG_MODE_MINIMED_NAS) && (frf_regs(1) == frf_before) &&
                   (frf_before == (uint32_t)(((916600000ULL << 19) + 16000000ULL) / 32000000ULL));

    /* Interrupted on the first round (link drop): restore on that exit path too */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_SetFreq(916600000U);
    Fct_Init();
    Fct_StartLoop();
    g_host.mock_time_ms = 10;
    g_host.disconnect_at_ms = 20;
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    bool int_ok = (Subg_GetMode() == SUBG_MODE_MINIMED_NAS) && (frf_regs(1) == frf_before);
    Fct_StopLoop();
    EXPECT(full_ok && int_ok,
           "factory_subg_test_restores_mode_and_freq",
           "Factory sub-GHz test left the radio on another band/frequency");
}

static void test_factory_sn_burn_static_source(void) {
    /* fstorage can still read the source after Flash_Write returns (timeout path): read it
     * after Fct_Process returned. A stack buffer trips ASan stack-use-after-return. */
    host_reset();
    Fct_Init();
    Fct_StartLoop();
    uint8_t cmd[] = {0x08, 0x11, 0x22, 0x33, 0x44};
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    uint8_t seen[4] = {0};
    if (g_host.flash_last_src != NULL) memcpy(seen, g_host.flash_last_src, 4);
    const uint8_t exp[4] = {0x11, 0x22, 0x33, 0x44};
    bool ok_write = g_host.flash_write_calls == 1 && memcmp(seen, exp, 4) == 0 &&
                    g_host.last_nus[2] == 0xAA;

    /* Flash failure must be reported, not success */
    host_reset();
    Fct_Init();
    Fct_StartLoop();
    g_host.flash_write_fail = 1;
    Fct_PutReq(cmd, sizeof(cmd));
    pump_loops();
    bool fail_reported = g_host.nus_send_count == 1 && g_host.last_nus[2] == 0xBB;
    Fct_StopLoop();
    EXPECT(ok_write && fail_reported,
           "factory_sn_burn_static_buffer_and_result",
           "SN burn used a stack source buffer or reported success on a failed Flash write");
}

static void test_rf69_433_high_sensitivity_lna_matches_sw33(void) {
    host_reset();
    Subg_Init();
    bool lna_433_ok = (host_get_rf_reg(0, REG_TESTLNA) == RF_TESTLNA_HIGH_SENSITIVITY);
    bool lna_916_untouched = (host_get_rf_reg(1, REG_TESTLNA) == 0x00);
    bool pa_untouched = (host_get_rf_reg(0, REG_PALEVEL) == 0x00 &&
                         host_get_rf_reg(1, REG_PALEVEL) == 0x00);
    Subg_SetMode(SUBG_MODE_MINIMED_WWL);
    Subg_CfgRf();
    bool lna_868_untouched = (host_get_rf_reg(1, REG_TESTLNA) == 0x00);
    EXPECT(lna_433_ok && lna_916_untouched && lna_868_untouched && pa_untouched,
           "rf69_433_testlna_high_sensitivity_sw33_parity",
           "REG_TESTLNA=0x2D missing on 433 MHz or unexpectedly altered on 916/868 MHz / REG_PALEVEL");
}

static void test_mdmcfg4_symmetric_mode_switch_and_inactive_sleep(void) {
    /* Loop-style reset + 0x0C switching without prior FREQ writes (syncs defaults) */
    aps_fresh(SUBG_MODE_MINIMED_NAS);
    uint8_t m_wwl[] = {0x03, 0x06, 0x0C, 0x59};
    uint8_t m_nas[] = {0x03, 0x06, 0x0C, 0x99};
    uint8_t m_pod[] = {0x03, 0x06, 0x0C, 0xCA};
    uint8_t got[3];
    const uint8_t exp_wwl[3] = {0x24, 0x2E, 0x66};
    const uint8_t exp_nas[3] = {0x26, 0x30, 0x83};
    const uint8_t exp_pod[3] = {0x12, 0x14, 0x83};

    Aps_PutCmd(m_wwl, sizeof(m_wwl), 0); pump_loops();
    read_freq_regs(got);
    bool wwl_ok = (Subg_GetMode() == SUBG_MODE_MINIMED_WWL) &&
                  (memcmp(got, exp_wwl, 3) == 0) &&
                  ((host_get_rf_reg(0, REG_OPMODE) & 0x1CU) == RF_OPMODE_SLEEP);

    Aps_PutCmd(m_nas, sizeof(m_nas), 0); pump_loops();
    read_freq_regs(got);
    bool nas_ok = (Subg_GetMode() == SUBG_MODE_MINIMED_NAS) &&
                  (memcmp(got, exp_nas, 3) == 0) &&
                  ((host_get_rf_reg(0, REG_OPMODE) & 0x1CU) == RF_OPMODE_SLEEP);

    Aps_PutCmd(m_pod, sizeof(m_pod), 0); pump_loops();
    read_freq_regs(got);
    bool pod_ok = (Subg_GetMode() == SUBG_MODE_OMNIPOD) &&
                  (memcmp(got, exp_pod, 3) == 0) &&
                  ((host_get_rf_reg(1, REG_OPMODE) & 0x1CU) == RF_OPMODE_SLEEP);

    /* AAPS order (0x0B -> 0x0A -> 0x09 -> 0x0C): preserve custom in-band NAS 916.650 MHz */
    uint32_t nas_reg24 = (uint32_t)(((uint64_t)916650000ULL << 16) / 24000000ULL);
    uint8_t nw0[] = {0x03, 0x06, 0x0B, (uint8_t)(nas_reg24 & 0xFFU)};
    uint8_t nw1[] = {0x03, 0x06, 0x0A, (uint8_t)((nas_reg24 >> 8) & 0xFFU)};
    uint8_t nw2[] = {0x03, 0x06, 0x09, (uint8_t)((nas_reg24 >> 16) & 0xFFU)};
    Aps_PutCmd(nw0, sizeof(nw0), 0); pump_loops();
    Aps_PutCmd(nw1, sizeof(nw1), 0); pump_loops();
    Aps_PutCmd(nw2, sizeof(nw2), 0); pump_loops();
    Aps_PutCmd(m_nas, sizeof(m_nas), 0); pump_loops();
    uint32_t nas_got_reg = ((uint32_t)nw2[3] << 16) | ((uint32_t)nw1[3] << 8) | nw0[3];
    bool aaps_nas_ok = (Subg_GetMode() == SUBG_MODE_MINIMED_NAS) &&
                       (frf_regs(1) == expect_frf_from_cc111x(nas_got_reg)) &&
                       ((host_get_rf_reg(0, REG_OPMODE) & 0x1CU) == RF_OPMODE_SLEEP);

    /* AAPS order back to Omnipod 433.910 MHz (-3000 Hz offset applied by Subg_SetFreq) */
    uint32_t pod_reg24 = (uint32_t)(((uint64_t)433910000ULL << 16) / 24000000ULL);
    uint32_t pod_hz = ((uint64_t)pod_reg24 * 24000000ULL) >> 16;
    uint32_t pod_exp_frf = (uint32_t)((((uint64_t)(pod_hz - 3000U) << 19) + 16000000ULL) / 32000000ULL);
    uint8_t pw0[] = {0x03, 0x06, 0x0B, (uint8_t)(pod_reg24 & 0xFFU)};
    uint8_t pw1[] = {0x03, 0x06, 0x0A, (uint8_t)((pod_reg24 >> 8) & 0xFFU)};
    uint8_t pw2[] = {0x03, 0x06, 0x09, (uint8_t)((pod_reg24 >> 16) & 0xFFU)};
    Aps_PutCmd(pw0, sizeof(pw0), 0); pump_loops();
    Aps_PutCmd(pw1, sizeof(pw1), 0); pump_loops();
    Aps_PutCmd(pw2, sizeof(pw2), 0); pump_loops();
    Aps_PutCmd(m_pod, sizeof(m_pod), 0); pump_loops();
    bool aaps_pod_ok = (Subg_GetMode() == SUBG_MODE_OMNIPOD) &&
                       (frf_regs(0) == pod_exp_frf) &&
                       ((host_get_rf_reg(1, REG_OPMODE) & 0x1CU) == RF_OPMODE_SLEEP);

    EXPECT(wwl_ok && nas_ok && pod_ok && aaps_nas_ok && aaps_pod_ok,
           "mdmcfg4_symmetric_mode_switch_and_inactive_sleep",
           "MDMCFG4 0x59/0x99/0xCA switching failed to preserve frequency or sleep inactive chip");
}

static void test_rx_overrun_and_payloadready_unwedge_engine(void) {
    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;

    /* Minimed FIFOOVERRUN -> re-arm RX -> receive real packet */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    g_host.inject_rx_fifooverrun = 1;
    const uint8_t pkt[] = {0xA7, 0x12, 0x34, 0x00};
    memcpy(g_host.pending_rx_after_restart[1], pkt, sizeof(pkt));
    g_host.pending_rx_after_restart_len[1] = (int)sizeof(pkt);
    eSubgRxStatus_t st1 = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    bool mm_ovr_ok = (st1 == SUBG_RX_OK && rx_len == 3 && memcmp(rx, pkt, 3) == 0 &&
                      g_host.rx_mode_entries[1] >= 2);

    /* Omnipod empty-FIFO PAYLOADREADY -> re-arm RX -> receive real packet */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    g_host.inject_rx_payloadready = 1;
    const uint8_t pod[] = {0x65, 0x9A, 0x56, 0x00};
    memcpy(g_host.pending_rx_after_restart[0], pod, sizeof(pod));
    g_host.pending_rx_after_restart_len[0] = (int)sizeof(pod);
    rx_len = 0;
    eSubgRxStatus_t st2 = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    bool op_pr_ok = (st2 == SUBG_RX_OK && rx_len == 3 && memcmp(rx, pod, 3) == 0 &&
                     g_host.rx_mode_entries[0] >= 2);

    /* Truncated Minimed frame (no trailing 0x00) + PAYLOADREADY -> return immediately */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    const uint8_t trunc[] = {0xA7, 0x12};
    memcpy(g_host.pending_rx_on_mode[1], trunc, sizeof(trunc));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(trunc);
    g_host.inject_rx_payloadready = 1;
    g_host.mock_time_ms = 10;
    rx_len = 0;
    eSubgRxStatus_t st3 = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 5000, 0);
    bool mm_trunc_ok = (st3 == SUBG_RX_OK && rx_len == 2 && rx[0] == 0xA7 && rx[1] == 0x12 &&
                        g_host.mock_time_ms < 500);

    EXPECT(mm_ovr_ok && op_pr_ok && mm_trunc_ok,
           "rx_overrun_and_payloadready_unwedge_engine",
           "FIFOOVERRUN/PAYLOADREADY failed to re-arm RX or terminate truncated frame promptly");
}

static void test_rx_idle_sleeps_cpu_with_spim_disabled(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    uint8_t rx[32] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 50, 0);
    EXPECT(st == SUBG_RX_TIMEOUT && rx_len == 0 &&
           g_host.pwr_idle_calls > 0 &&
           g_host.pwr_idle_with_spi_asleep == g_host.pwr_idle_calls &&
           g_host.spi_inited_now == 0,
           "rx_idle_sleeps_cpu_with_spim_disabled",
           "Idle RX did not sleep CPU with SPIM0 disabled or left SPIM0 active on exit");
}

static uint8_t test_crc8_minimed(const uint8_t *data, size_t len) {
    uint8_t c = 0;
    for (size_t i = 0; i < len; i++) {
        c ^= data[i];
        for (int b = 0; b < 8; b++) {
            c = (c & 0x80U) ? (uint8_t)((c << 1) ^ 0x9BU) : (uint8_t)(c << 1);
        }
    }
    return c;
}

static void test_rx_minimed_payloadready_drains_107th_byte(void) {
    /* Subcase A: Synthetic 71-byte Minimed 722 frame (serial 0x123456) -> 106-byte prefix + delayed 0x45 byte #107, CRC8=0x84. */
    static const uint8_t frame_a_prefix[106] = {
        0xA9, 0x6C, 0x72, 0x8F, 0x49, 0x66, 0x65, 0xA5, 0x71, 0x71, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x6B
    };
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_WWL);
    Subg_ClrIntFlg();
    memcpy(g_host.pending_rx_on_mode[1], frame_a_prefix, sizeof(frame_a_prefix));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(frame_a_prefix);
    g_host.delayed_rx_byte[1] = 0x45;
    g_host.delayed_rx_valid[1] = 1;
    g_host.delayed_rx_wait_polls[1] = 2;

    uint8_t rx[128] = {0};
    uint8_t dec[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    uint16_t dec_len = (rx_len == 107) ? decode_4b6b(rx, dec, rx_len) : 0;
    EXPECT(st == SUBG_RX_OK && rx_len == 107 && rx[106] == 0x45 &&
           dec_len == 71 && dec[70] == 0x84 && test_crc8_minimed(dec, 70) == dec[70],
           "rx_minimed_payloadready_drains_107th_byte_0x45",
           "minimed_rx dropped delayed 107th byte (0x45) on PAYLOADREADY race");

    /* Subcase B: Synthetic 71-byte Minimed 722 frame (serial 0x123456) -> 106-byte prefix + delayed 0xC0 byte #107, CRC8=0x3C. */
    static const uint8_t frame_b_prefix[106] = {
        0xA9, 0x6C, 0x72, 0x8F, 0x49, 0x66, 0x65, 0xA5, 0x72, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55,
        0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x55, 0x8E
    };
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_WWL);
    Subg_ClrIntFlg();
    memcpy(g_host.pending_rx_on_mode[1], frame_b_prefix, sizeof(frame_b_prefix));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(frame_b_prefix);
    g_host.delayed_rx_byte[1] = 0xC0;
    g_host.delayed_rx_valid[1] = 1;
    g_host.delayed_rx_wait_polls[1] = 1;

    memset(rx, 0, sizeof(rx));
    memset(dec, 0, sizeof(dec));
    rx_len = 0;
    st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    dec_len = (rx_len == 107) ? decode_4b6b(rx, dec, rx_len) : 0;
    EXPECT(st == SUBG_RX_OK && rx_len == 107 && rx[106] == 0xC0 &&
           dec_len == 71 && dec[70] == 0x3C && test_crc8_minimed(dec, 70) == dec[70],
           "rx_minimed_payloadready_drains_107th_byte_0xc0",
           "minimed_rx dropped or stripped valid 107th byte 0xC0");

    /* Subcase C: Short 7-byte Minimed packet -> 11 raw bytes ending in 0xC0 + 0x00 terminator. */
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    static const uint8_t short_11b_plus_zero[12] = {
        0xA9, 0x6C, 0x72, 0x8F, 0x45, 0x55, 0x55, 0x55, 0x55, 0x65, 0xC0, 0x00
    };
    memcpy(g_host.pending_rx_on_mode[1], short_11b_plus_zero, sizeof(short_11b_plus_zero));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(short_11b_plus_zero);
    memset(rx, 0, sizeof(rx));
    rx_len = 0;
    st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 11 && rx[10] == 0xC0,
           "rx_minimed_short_11b_preserves_trailing_0xc0",
           "minimed_rx stripped valid trailing 0xC0 on odd-length (11 % 3 == 2) 4b6b packet");
}

static void test_rx_omnipod_payloadready_drains_80th_byte(void) {
    static const uint8_t pattern[4] = {0x65, 0x5A, 0x9A, 0xA6};
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_OMNIPOD);
    Subg_ClrIntFlg();
    for (int i = 0; i < 79; i++) {
        g_host.pending_rx_on_mode[0][i] = pattern[i & 3];
    }
    g_host.pending_rx_on_mode_len[0] = 79;
    g_host.delayed_rx_byte[0] = 0x65;
    g_host.delayed_rx_valid[0] = 1;
    g_host.delayed_rx_wait_polls[0] = 2;

    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 80 && rx[79] == 0x65,
           "rx_omnipod_payloadready_drains_80th_byte",
           "omnipod_rx dropped delayed 80th byte (0x65) on PAYLOADREADY race");
}

static void test_rx_payloadready_drain_discards_on_fifooverrun(void) {
    host_reset();
    Subg_Init();
    Subg_SetMode(SUBG_MODE_MINIMED_NAS);
    Subg_ClrIntFlg();
    const uint8_t partial[] = {0xA7, 0x12};
    memcpy(g_host.pending_rx_on_mode[1], partial, sizeof(partial));
    g_host.pending_rx_on_mode_len[1] = (int)sizeof(partial);
    g_host.inject_rx_payloadready = 1;
    g_host.inject_rx_fifooverrun = 1;
    const uint8_t clean[] = {0xA7, 0x99, 0x00};
    memcpy(g_host.pending_rx_after_restart[1], clean, sizeof(clean));
    g_host.pending_rx_after_restart_len[1] = (int)sizeof(clean);

    uint8_t rx[128] = {0};
    uint8_t rx_len = 0;
    eSubgRxStatus_t st = Subg_GetPkt(rx, (uint8_t)sizeof(rx), &rx_len, 500, 0);
    EXPECT(st == SUBG_RX_OK && rx_len == 2 && rx[0] == 0xA7 && rx[1] == 0x99 &&
           g_host.rx_mode_entries[1] >= 2,
           "rx_payloadready_drain_discards_on_fifooverrun",
           "FIFOOVERRUN did not beat PAYLOADREADY and restart RX for clean frame");
}
#endif

int main(void) {
    setvbuf(stdout, NULL, _IONBF, 0); /* keep output if a sanitizer aborts */
    printf("=== OrangeLink Pro Host Repro Suite ===\n");
    test_issue3_cmd_update_reg_preempt();
    test_issue3_modeready_hang();
    test_issue2_4b6b_odd_pad();
    test_issue2_preserve_trailing_crc_zero();
    test_issue2_short_send_and_listen();
    test_issue2_minimed_rx_zero_glitch();
    test_omnipod_tx_timecnt_and_fifo();
    test_ble_disconnect_clears_stale_cmd();
    test_battery_table_and_negative_saadc();
    test_motor_buzzer_pwm0_arbitration();
    test_factory_div_zero();
    test_issue2_encode_pkt_len_wrap();
#ifdef FW34_AFTER
    test_rx_continuous_zero_noise_times_out();
    test_rx_stuck_modeready_aborts_immediately();
    test_omnipod_tx_long_preamble_feeds_wdt();
    test_get_pkt_60s_slices_no_wdt_starvation();
    test_freq_dirty_applied_before_tx_len_check();
    test_uldivmod_helper_boundaries();
    test_subg_get_pkt_maxlen_no_overflow();
    test_listen_and_decode_continuous_noise_feeds_wdt();
    test_decode_manchester_invalid_returns_zero();
    test_pwm0_owner_none_does_not_kill_other();
    test_send_and_listen_retries_feed_wdt();
    test_sync_freq_reg_exact_defaults();
    test_subg_recover_rf_restores_freq();
    test_factory_subg_test_feeds_wdt();
    test_aaps_freq0_first_then_mdmcfg4_keeps_868();
    test_freq2_first_then_mdmcfg4_keeps_868();
    test_boot_freq_regs_match_boot_mode();
    test_send_pkt_disconnect_mid_tx_replies_bb();
    test_send_pkt_modeready_failure_replies_rf_error();
    test_send_and_listen_tx_failure_skips_listen();
    test_tx_over_budget_rejected();
    test_tx_20s_sequence_feeds_wdt();
    test_tx_runtime_ceiling_aborts_before_wdt();
    test_rx_leading_noise_restarts_engine();
    test_rx_trailing_glitch_keeps_listening();
    test_get_statistics_reports_uptime();
    test_factory_subtest_restores_rf();
    test_factory_sn_burn_static_source();
    test_rf69_433_high_sensitivity_lna_matches_sw33();
    test_mdmcfg4_symmetric_mode_switch_and_inactive_sleep();
    test_rx_overrun_and_payloadready_unwedge_engine();
    test_rx_idle_sleeps_cpu_with_spim_disabled();
    test_rx_minimed_payloadready_drains_107th_byte();
    test_rx_omnipod_payloadready_drains_80th_byte();
    test_rx_payloadready_drain_discards_on_fifooverrun();
#endif
    printf("=== Summary: %d failure(s) ===\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
