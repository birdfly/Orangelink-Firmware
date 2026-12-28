#ifndef NRF_GPIO_H
#define NRF_GPIO_H
#include "host_stubs.h"
static inline void nrf_gpio_cfg_output(uint32_t pin) { if (pin < 32) g_host.gpio_pin_state[pin] = g_host.gpio_pin_state[pin]; }
static inline void nrf_gpio_pin_clear(uint32_t pin) { if (pin < 32) g_host.gpio_pin_state[pin] = 0; }
static inline void nrf_gpio_pin_set(uint32_t pin) { if (pin < 32) g_host.gpio_pin_state[pin] = 1; }
static inline void nrf_gpio_cfg_default(uint32_t pin) { if (pin < 32) g_host.gpio_default_calls[pin]++; }
static inline uint32_t nrf_gpio_pin_out_read(uint32_t pin) { return (pin < 32) ? (uint32_t)g_host.gpio_pin_state[pin] : 0; }
#endif
