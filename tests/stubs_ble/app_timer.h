/* Host replacement for app_timer.h (no RTC1 / SWI on the host). */
#ifndef APP_TIMER_H__
#define APP_TIMER_H__
#include <stdint.h>
typedef void (*app_timer_timeout_handler_t)(void *p_context);
typedef struct { app_timer_timeout_handler_t handler; void *ctx; int running; } app_timer_t;
typedef app_timer_t *app_timer_id_t;
#define APP_TIMER_DEF(name) static app_timer_t name##_data; static app_timer_id_t name = &name##_data
#define APP_TIMER_MODE_SINGLE_SHOT 0
#define APP_TIMER_MODE_REPEATED    1
#define APP_TIMER_TICKS(ms) (ms)
uint32_t app_timer_create(app_timer_id_t const *p_id, int mode, app_timer_timeout_handler_t handler);
uint32_t app_timer_start(app_timer_id_t id, uint32_t ticks, void *p_context);
uint32_t app_timer_stop(app_timer_id_t id);
#endif
