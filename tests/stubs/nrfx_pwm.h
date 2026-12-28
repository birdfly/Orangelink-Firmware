#ifndef NRFX_PWM_H
#define NRFX_PWM_H
#include "host_stubs.h"
typedef struct { int inst; } nrfx_pwm_t;
#define NRFX_PWM_INSTANCE(n) { .inst = (n) }
#define NRFX_PWM_PIN_NOT_USED 0xFF
#define NRFX_PWM_FLAG_LOOP 1
typedef uint16_t nrf_pwm_values_common_t;
typedef struct {
    struct { const nrf_pwm_values_common_t *p_common; } values;
    uint16_t length;
    uint32_t repeats;
    uint32_t end_delay;
} nrf_pwm_sequence_t;
#define NRF_PWM_VALUES_LENGTH(arr) 1
typedef struct {
    uint8_t output_pins[4];
    uint16_t top_value;
} nrfx_pwm_config_t;
#define NRFX_PWM_DEFAULT_CONFIG { {0xFF,0xFF,0xFF,0xFF}, 0 }
uint32_t nrfx_pwm_init(nrfx_pwm_t const *p_inst, nrfx_pwm_config_t const *p_cfg, void *handler);
void nrfx_pwm_uninit(nrfx_pwm_t const *p_inst);
bool nrfx_pwm_stop(nrfx_pwm_t const *p_inst, bool wait);
uint32_t nrfx_pwm_simple_playback(nrfx_pwm_t const *p_inst, nrf_pwm_sequence_t const *p_seq, uint16_t count, uint32_t flags);
#endif
