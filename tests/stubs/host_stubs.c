#include "host_stubs.h"
#include "app_timer.h"
#include "app_ble.h"
#include "app_indication.h"
#include "led.h"
#include "ocp.h"
#include "nrf_drv_spi.h"
#include "nrfx_pwm.h"
#include "rf69_regisers.h"
#include "boards.h"

host_stub_state_t g_host;

static host_timer_t *s_timers[32];
static int s_timer_cnt = 0;
static int s_cur_spi_dev = -1;
static uint8_t s_spi_reg_addr = 0;
static int s_spi_phase = 0;
static int s_spi_inited = 0;

void host_reset(void) {
    memset(&g_host, 0, sizeof(g_host));
    s_timer_cnt = 0;
    memset(s_timers, 0, sizeof(s_timers));
    g_host.ble_state = BLE_STATE_CONNECTED;
    g_host.spi_abort_after = 0;
    /* Default MODEREADY = 1, FIFO empty (FIFONOTEMPTY=0), RSSIDONE=1 */
    g_host.rf_regs[0][REG_IRQFLAGS1] = RF_IRQFLAGS1_MODEREADY;
    g_host.rf_regs[1][REG_IRQFLAGS1] = RF_IRQFLAGS1_MODEREADY;
    g_host.rf_regs[0][REG_RSSICONFIG] = RF_RSSI_DONE;
    g_host.rf_regs[1][REG_RSSICONFIG] = RF_RSSI_DONE;
    g_host.rf_regs[0][REG_IRQFLAGS2] = RF_IRQFLAGS2_PACKETSENT;
    g_host.rf_regs[1][REG_IRQFLAGS2] = RF_IRQFLAGS2_PACKETSENT;
    g_host.rf_regs[0][REG_OPMODE] = RF_OPMODE_STANDBY;
    g_host.rf_regs[1][REG_OPMODE] = RF_OPMODE_STANDBY;
    /* NSS high idle */
    g_host.gpio_pin_state[SPI_NSS_0_PIN] = 1;
    g_host.gpio_pin_state[SPI_NSS_1_PIN] = 1;
    s_cur_spi_dev = -1;
    s_spi_reg_addr = 0;
    s_spi_phase = 0;
    s_spi_inited = 0;
}

uint32_t app_timer_create(app_timer_id_t *p_timer_id, int mode, host_timer_cb_t handler) {
    (*p_timer_id)->mode = mode;
    (*p_timer_id)->cb = handler;
    (*p_timer_id)->running = false;
    bool found = false;
    for (int i = 0; i < s_timer_cnt; i++) {
        if (s_timers[i] == *p_timer_id) { found = true; break; }
    }
    if (!found && s_timer_cnt < 32) {
        s_timers[s_timer_cnt++] = *p_timer_id;
    }
    return 0;
}

uint32_t app_timer_start(app_timer_id_t timer_id, uint32_t timeout_ticks, void *p_context) {
    timer_id->ticks = timeout_ticks;
    timer_id->ctx = p_context;
    timer_id->running = true;
    return 0;
}

uint32_t app_timer_stop(app_timer_id_t timer_id) {
    timer_id->running = false;
    return 0;
}

void host_fire_timers(void) {
    for (int i = 0; i < s_timer_cnt; i++) {
        if (s_timers[i]->running && s_timers[i]->cb) {
            s_timers[i]->cb(s_timers[i]->ctx);
        }
    }
}

void host_push_rx(int dev, const uint8_t *data, int len) {
    for (int i = 0; i < len; i++) {
        g_host.rx_fifo[dev][g_host.rx_fifo_tail[dev]++ & 0xFF] = data[i];
    }
}

void host_set_rf_reg(int dev, uint8_t reg, uint8_t val) {
    g_host.rf_regs[dev][reg & 0x7F] = val;
}

uint8_t host_get_rf_reg(int dev, uint8_t reg) {
    return g_host.rf_regs[dev][reg & 0x7F];
}

/* SPI mock backing rf69.c */
static int active_dev(void) {
    if (g_host.gpio_pin_state[SPI_NSS_0_PIN] == 0) return 0;
    if (g_host.gpio_pin_state[SPI_NSS_1_PIN] == 0) return 1;
    return 0;
}

uint32_t nrf_drv_spi_init(nrf_drv_spi_t const *p_inst, nrf_drv_spi_config_t const *p_cfg, void *handler, void *ctx) {
    (void)p_inst; (void)p_cfg; (void)handler; (void)ctx;
    s_spi_inited = 1;
    g_host.spi_inited_now = 1;
    return 0;
}

void nrf_drv_spi_uninit(nrf_drv_spi_t const *p_inst) {
    (void)p_inst;
    s_spi_inited = 0;
    g_host.spi_inited_now = 0;
    s_spi_phase = 0;
}

static uint8_t rf_read_reg_mock(int dev, uint8_t reg) {
    reg &= 0x7F;
    if (reg == REG_IRQFLAGS1) {
        uint8_t v = g_host.rf_regs[dev][reg];
        if (g_host.stuck_modeready) {
            v &= ~RF_IRQFLAGS1_MODEREADY;
        } else {
            v |= RF_IRQFLAGS1_MODEREADY;
        }
        return v;
    }
    if (reg == REG_IRQFLAGS2) {
        uint8_t v = 0;
        if (g_host.rx_fifo_head[dev] != g_host.rx_fifo_tail[dev]) {
            v |= RF_IRQFLAGS2_FIFONOTEMPTY;
        } else if (g_host.continuous_rx_zero) {
            v |= RF_IRQFLAGS2_FIFONOTEMPTY;
            g_host.mock_time_ms += 1;
        } else if (g_host.continuous_noise_burst) {
            /* Emit an undecodable 4-byte non-zero noise burst + 0x00 terminator every interval ms */
            g_host.mock_time_ms += 1;
            g_host.noise_burst_countdown_ms--;
            if (g_host.noise_burst_countdown_ms <= 0) {
                uint8_t bad_noise[] = {0xFF, 0xFF, 0xFF, 0xFF, 0x00};
                host_push_rx(dev, bad_noise, (int)sizeof(bad_noise));
                g_host.noise_burst_countdown_ms = g_host.noise_burst_interval_ms > 0 ? g_host.noise_burst_interval_ms : 400;
                v |= RF_IRQFLAGS2_FIFONOTEMPTY;
            } else {
                v |= RF_IRQFLAGS2_PACKETSENT;
            }
        } else if (g_host.tx_fifo_never_empty) {
            v |= RF_IRQFLAGS2_FIFONOTEMPTY;
            g_host.is_fifo_empty_polls++;
            g_host.mock_time_ms += 1;
        } else {
            v |= RF_IRQFLAGS2_PACKETSENT;
            if (g_host.delayed_rx_valid[dev]) {
                if (g_host.delayed_rx_wait_polls[dev] > 0) {
                    g_host.delayed_rx_wait_polls[dev]--;
                    v |= RF_IRQFLAGS2_PAYLOADREADY;
                } else {
                    g_host.delayed_rx_valid[dev] = 0;
                    host_push_rx(dev, &g_host.delayed_rx_byte[dev], 1);
                    v |= RF_IRQFLAGS2_FIFONOTEMPTY | RF_IRQFLAGS2_PAYLOADREADY;
                }
            }
            if (g_host.inject_rx_fifooverrun > 0) {
                g_host.inject_rx_fifooverrun--;
                v |= RF_IRQFLAGS2_FIFOOVERRUN;
            }
            if (g_host.inject_rx_payloadready > 0) {
                g_host.inject_rx_payloadready--;
                v |= RF_IRQFLAGS2_PAYLOADREADY;
            }
            g_host.mock_time_ms += 1;
        }
        if (g_host.tx_fifo_len[dev] >= 66) {
            v |= RF_IRQFLAGS2_FIFOFULL;
        }
        if (g_host.tx_fifo_len[dev] >= 33) {
            v |= RF_IRQFLAGS2_FIFOLEVEL;
        }
        return v;
    }
    if (reg == REG_FIFO) {
        if (g_host.rx_fifo_head[dev] != g_host.rx_fifo_tail[dev]) {
            return g_host.rx_fifo[dev][g_host.rx_fifo_head[dev]++ & 0xFF];
        }
        return 0;
    }
    if (reg == REG_RSSIVALUE) {
        return 140; /* -70 dBm */
    }
    return g_host.rf_regs[dev][reg];
}

static void rf_write_reg_mock(int dev, uint8_t reg, uint8_t val) {
    reg &= 0x7F;
    if (reg == REG_FIFO) {
        if (g_host.tx_fifo_len[dev] < (int)sizeof(g_host.tx_fifo[dev])) {
            g_host.tx_fifo[dev][g_host.tx_fifo_len[dev]++] = val;
        }
        if (g_host.last_tx_len < sizeof(g_host.last_tx)) {
            g_host.last_tx[g_host.last_tx_len++] = val;
        }
        return;
    }
    if (reg == REG_IRQFLAGS2 && (val & RF_IRQFLAGS2_FIFOOVERRUN)) {
        g_host.rx_fifo_head[dev] = g_host.rx_fifo_tail[dev];
        g_host.tx_fifo_len[dev] = 0;
        return;
    }
    g_host.rf_regs[dev][reg] = val;
    if (reg == REG_OPMODE && (val & 0x1C) == RF_OPMODE_RECEIVER) {
        g_host.rx_mode_entries[dev]++;
        if (g_host.pending_rx_on_mode_len[dev] > 0) {
            host_push_rx(dev, g_host.pending_rx_on_mode[dev], g_host.pending_rx_on_mode_len[dev]);
            g_host.pending_rx_on_mode_len[dev] = 0;
        } else if (g_host.rx_mode_entries[dev] >= 2 && g_host.pending_rx_after_restart_len[dev] > 0) {
            host_push_rx(dev, g_host.pending_rx_after_restart[dev], g_host.pending_rx_after_restart_len[dev]);
            g_host.pending_rx_after_restart_len[dev] = 0;
        }
    }
}

uint32_t nrf_drv_spi_transfer(nrf_drv_spi_t const *p_inst, uint8_t const *p_tx, uint16_t tx_len, uint8_t *p_rx, uint16_t rx_len) {
    (void)p_inst;
    g_host.spi_transfer_count++;
    if (g_host.spi_active) {
        g_host.spi_calls_during_put++;
    }
    int dev = active_dev();
    if (p_tx && tx_len >= 1) {
        if (rx_len == 0 && tx_len == 1) {
            /* Legacy 2-phase read step 1 */
            s_cur_spi_dev = dev;
            s_spi_reg_addr = p_tx[0] & 0x7F;
            s_spi_phase = 1;
            return 0;
        }
        if (rx_len >= 1 && s_spi_phase == 1 && tx_len == 1 && rx_len == 1) {
            /* Legacy 2-phase read step 2 */
            p_rx[0] = rf_read_reg_mock(s_cur_spi_dev, s_spi_reg_addr);
            s_spi_phase = 0;
            return 0;
        }
        if (p_tx[0] & 0x80) {
            /* Write (single or burst) */
            uint8_t reg = p_tx[0] & 0x7F;
            for (uint16_t i = 1; i < tx_len; i++) {
                rf_write_reg_mock(dev, reg, p_tx[i]);
            }
            if (p_rx && rx_len > 0) {
                memset(p_rx, 0, rx_len);
            }
        } else {
            /* Combined 2-byte read */
            uint8_t reg = p_tx[0] & 0x7F;
            if (p_rx && rx_len >= 2) {
                p_rx[0] = 0;
                p_rx[1] = rf_read_reg_mock(dev, reg);
            } else if (p_rx && rx_len == 1) {
                p_rx[0] = rf_read_reg_mock(dev, reg);
            }
        }
    }
    return 0;
}

/* PWM mock */
uint32_t nrfx_pwm_init(nrfx_pwm_t const *p_inst, nrfx_pwm_config_t const *p_cfg, void *handler) {
    (void)p_inst; (void)handler;
    g_host.pwm_init_count++;
    g_host.pwm_last_pin = p_cfg->output_pins[0];
    g_host.pwm_active = 1;
    return 0;
}
void nrfx_pwm_uninit(nrfx_pwm_t const *p_inst) {
    (void)p_inst;
    g_host.pwm_uninit_count++;
    g_host.pwm_active = 0;
}
bool nrfx_pwm_stop(nrfx_pwm_t const *p_inst, bool wait) {
    (void)p_inst; (void)wait;
    g_host.pwm_stop_count++;
    return true;
}
uint32_t nrfx_pwm_simple_playback(nrfx_pwm_t const *p_inst, nrf_pwm_sequence_t const *p_seq, uint16_t count, uint32_t flags) {
    (void)p_inst; (void)p_seq; (void)count; (void)flags;
    return 0;
}

/* Delay & Timer */
static void host_check_disconnect(void) {
    if (g_host.disconnect_at_ms != 0 && g_host.mock_time_ms >= g_host.disconnect_at_ms) {
        g_host.ble_state = BLE_STATE_ADV;
    }
}
void nrf_delay_ms(uint32_t ms) {
    g_host.mock_time_ms += ms;
    host_check_disconnect();
    if (!g_host.tx_fifo_never_empty) {
        for (int d = 0; d < 2; d++) {
            int drain = (int)(ms * 5);
            if (g_host.tx_fifo_len[d] > drain) g_host.tx_fifo_len[d] -= drain;
            else g_host.tx_fifo_len[d] = 0;
        }
    }
}
void Pwr_MgmtIdle(void) {
    g_host.pwr_idle_calls++;
    if (!s_spi_inited) {
        g_host.pwr_idle_with_spi_asleep++;
    }
    host_check_disconnect();
}

void nrf_delay_us(uint32_t us) { (void)us; }
#ifdef FW34_AFTER
uint64_t Timer_GetCnt(void) { host_check_disconnect(); return g_host.mock_time_ms; }
#else
uint32_t Timer_GetCnt(void) { return (uint32_t)g_host.mock_time_ms; }
#endif
void wdt_feed(void *pContext) {
    (void)pContext;
    uint64_t gap = g_host.mock_time_ms - g_host.last_wdt_time_ms;
    if (gap > g_host.max_wdt_gap_ms) {
        g_host.max_wdt_gap_ms = gap;
    }
    g_host.last_wdt_time_ms = g_host.mock_time_ms;
    g_host.wdt_feed_count++;
}
#ifdef FW34_AFTER
void Wdt_FeedMain(void) { wdt_feed(NULL); }
#endif

/* Flash */
static uint8_t s_flash_page[4096];
void Flash_Read(void *pDest, const uint32_t srcAddr, uint32_t len) {
    (void)srcAddr;
    memset(pDest, 0xFF, len);
}
#ifdef HOST_FLASH_WRITE_VOID
void Flash_Write(uint32_t pageAddr, void const *pData, uint32_t len) {
#else
bool Flash_Write(uint32_t pageAddr, void const *pData, uint32_t len) {
#endif
    (void)pageAddr;
    g_host.flash_write_calls++;
    g_host.flash_last_src = (const uint8_t *)pData;
    g_host.flash_last_len = len;
    if (len <= sizeof(s_flash_page)) memcpy(s_flash_page, pData, len);
#ifndef HOST_FLASH_WRITE_VOID
    return g_host.flash_write_fail == 0;
#endif
}

/* BLE */
eBleState_t Ble_GetState(void) { return (eBleState_t)g_host.ble_state; }
void Ble_NoteValidNusCmd(void) { g_host.valid_nus_cmd_count++; }
void Ble_IpsNotifyRespCntAndSendData(uint8_t *data, int len) {
    if (g_host.ble_notify_count < 16) {
        int n = len < 256 ? len : 256;
        memcpy(g_host.ble_hist[g_host.ble_notify_count], data, n);
        g_host.ble_hist_len[g_host.ble_notify_count] = (uint16_t)n;
    }
    int n = len < 256 ? len : 256;
    memcpy(g_host.last_ble, data, n);
    g_host.last_ble_len = (uint16_t)n;
    g_host.ble_notify_count++;
}
#ifdef FW34_AFTER
void Ble_NusSendData(uint8_t *data, uint16_t len) {
#else
void Ble_NusSendData(uint8_t *data, uint8_t len) {
#endif
    int n = len < 256 ? len : 256;
    memcpy(g_host.last_nus, data, n);
    g_host.last_nus_len = (uint16_t)n;
    g_host.nus_send_count++;
}

/* LED & Indication */
void Led_Ctrl(eLedAction_t action, uint16_t times) { (void)action; (void)times; }
void Idc_SetType(eIndicationType_t type) { (void)type; }
bool Idc_ClearLowPower(void) { return false; }
void Kit_PrintBytes(const char *pTag, const char *pMsg, const uint8_t *pBuf, uint16_t len) {
    (void)pTag; (void)pMsg; (void)pBuf; (void)len;
}
