#ifndef APP_TIMER_H
#define APP_TIMER_H
#include "host_stubs.h"
typedef host_timer_t *app_timer_id_t;
#define APP_TIMER_DEF(name) static host_timer_t name##_inst; static app_timer_id_t name = &name##_inst
#define APP_TIMER_MODE_SINGLE_SHOT 0
#define APP_TIMER_MODE_REPEATED 1
#define APP_TIMER_TICKS(ms) (ms)
uint32_t app_timer_init(void);
uint32_t app_timer_create(app_timer_id_t *p_timer_id, int mode, host_timer_cb_t handler);
uint32_t app_timer_start(app_timer_id_t timer_id, uint32_t timeout_ticks, void *p_context);
uint32_t app_timer_stop(app_timer_id_t timer_id);
#endif
