#ifndef NRFX_SAADC_H
#define NRFX_SAADC_H
#include "host_stubs.h"
typedef int16_t nrf_saadc_value_t;
typedef struct { int dummy; } nrfx_saadc_evt_t;
typedef struct { int dummy; } nrfx_saadc_config_t;
typedef struct { int dummy; } nrf_saadc_channel_config_t;
typedef void (*nrfx_saadc_event_handler_t)(nrfx_saadc_evt_t const *p_evt);
#define NRF_SAADC_INPUT_AIN2 3
#define NRFX_SAADC_DEFAULT_CONFIG {0}
#define NRFX_SAADC_DEFAULT_CHANNEL_CONFIG_SE(pin) { (pin) }
static inline uint32_t nrfx_saadc_init(nrfx_saadc_config_t const *p, nrfx_saadc_event_handler_t cb) { (void)p; (void)cb; return NRF_SUCCESS; }
static inline void nrfx_saadc_uninit(void) {}
static inline uint32_t nrfx_saadc_channel_init(uint8_t ch, nrf_saadc_channel_config_t const *p) { (void)ch; (void)p; return NRF_SUCCESS; }
static inline uint32_t nrfx_saadc_sample_convert(uint8_t ch, nrf_saadc_value_t *p_val) { (void)ch; *p_val = (nrf_saadc_value_t)g_host.mock_saadc_value; return NRF_SUCCESS; }
#endif
