#ifndef HOST_STUBS_H
#define HOST_STUBS_H

#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <string.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef NRF_SUCCESS
#define NRF_SUCCESS 0
#endif

typedef uint32_t ret_code_t;
typedef void (*host_timer_cb_t)(void *p_context);

typedef struct {
    int id;
    int mode;
    host_timer_cb_t cb;
    void *ctx;
    bool running;
    uint32_t ticks;
} host_timer_t;

typedef struct {
    int tx_count;
    uint8_t last_tx[256];
    uint16_t last_tx_len;
    int ble_notify_count;
    uint8_t last_ble[256];
    uint16_t last_ble_len;
    uint8_t ble_hist[16][256];
    uint16_t ble_hist_len[16];
    int nus_send_count;
    uint8_t last_nus[256];
    uint16_t last_nus_len;
    int spi_active;
    int spi_calls_during_put;
    int spi_transfer_count;
    int spi_abort_after;
    int stuck_modeready;
    uint8_t rf_regs[2][128];
    uint8_t rx_fifo[2][256];
    int rx_fifo_head[2];
    int rx_fifo_tail[2];
    uint8_t tx_fifo[2][512];
    int tx_fifo_len[2];
    int tx_fifo_never_empty;
    int continuous_rx_zero;
    int continuous_noise_burst;
    int noise_burst_interval_ms;
    int noise_burst_countdown_ms;
    uint8_t pending_rx_on_mode[2][128];
    int pending_rx_on_mode_len[2];
    int is_fifo_empty_polls;
    int tx_preamble_bytes;
    int rf_mode_set_calls;
    uint64_t mock_time_ms;
    uint64_t last_wdt_time_ms;
    uint64_t max_wdt_gap_ms;
    int32_t mock_saadc_value;
    int ble_state;
    int valid_nus_cmd_count;
    int wdt_feed_count;
    int pwm_init_count;
    int pwm_uninit_count;
    int pwm_stop_count;
    int pwm_last_pin;
    int pwm_active;
    int gpio_pin_state[32];
    int gpio_default_calls[32];
    int subg_send_count;
    uint8_t last_subg_send[256];
    uint16_t last_subg_send_len;
    int subg_cfg_rf_calls;
    /* RFM69 packet-engine model: number of OPMODE writes entering RX per device, and bytes that
     * only arrive once the engine is re-armed (2nd or later RX entry) after a false sync. */
    int rx_mode_entries[2];
    uint8_t pending_rx_after_restart[2][64];
    int pending_rx_after_restart_len[2];
    /* Link drops (ble_state -> ADV) once mock time reaches this value (0 = never). */
    uint64_t disconnect_at_ms;
    /* Flash_Write observation: source pointer kept like fstorage does until the op completes. */
    int flash_write_calls;
    const uint8_t *flash_last_src;
    uint32_t flash_last_len;
    int flash_write_fail;
    /* Round 5: RX low-power idle sleep & IRQFLAGS2 fault injection. */
    int pwr_idle_calls;
    int pwr_idle_with_spi_asleep;
    int spi_inited_now;
    int inject_rx_fifooverrun;
    int inject_rx_payloadready;
    /* Delayed tail-byte race model: when RX FIFO drains empty and delayed_rx_valid[dev] != 0,
     * REG_IRQFLAGS2 returns RF_IRQFLAGS2_PAYLOADREADY with FIFONOTEMPTY=0 for
     * delayed_rx_wait_polls[dev] polls, then pushes delayed_rx_byte[dev] into rx_fifo[dev]. */
    uint8_t delayed_rx_byte[2];
    int delayed_rx_valid[2];
    int delayed_rx_wait_polls[2];
} host_stub_state_t;

extern host_stub_state_t g_host;

void host_reset(void);
void host_fire_timers(void);
void host_push_rx(int dev, const uint8_t *data, int len);
void host_set_rf_reg(int dev, uint8_t reg, uint8_t val);
uint8_t host_get_rf_reg(int dev, uint8_t reg);

#endif
