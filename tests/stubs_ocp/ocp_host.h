/* Host model of the nRF5 SDK pieces used by periph/onChip/ocp.c (fstorage, WDT, power, RTC1). */
#ifndef OCP_HOST_H
#define OCP_HOST_H
#include <stdint.h>
#include <stdbool.h>
#include <string.h>
#include "host_stubs.h"

#ifndef NRF_ERROR_INTERNAL
#define NRF_ERROR_INTERNAL 3
#endif
#ifndef NRF_ERROR_BUSY
#define NRF_ERROR_BUSY 17
#endif

/* fstorage */
typedef enum { NRF_FSTORAGE_EVT_READ_RESULT, NRF_FSTORAGE_EVT_WRITE_RESULT, NRF_FSTORAGE_EVT_ERASE_RESULT } nrf_fstorage_evt_id_t;
typedef struct { nrf_fstorage_evt_id_t id; ret_code_t result; uint32_t addr; void const *p_src; uint32_t len; void *p_param; } nrf_fstorage_evt_t;
typedef void (*nrf_fstorage_evt_handler_t)(nrf_fstorage_evt_t *p_evt);
typedef struct { int unused; } nrf_fstorage_api_t;
typedef struct { nrf_fstorage_api_t const *p_api; nrf_fstorage_evt_handler_t evt_handler; uint32_t start_addr; uint32_t end_addr; } nrf_fstorage_t;
#define NRF_FSTORAGE_DEF(inst) inst
extern nrf_fstorage_api_t nrf_fstorage_sd;
ret_code_t nrf_fstorage_init(nrf_fstorage_t *p_fs, nrf_fstorage_api_t *p_api, void *p_param);
ret_code_t nrf_fstorage_erase(nrf_fstorage_t const *p_fs, uint32_t page_addr, uint32_t len, void *p_param);
ret_code_t nrf_fstorage_write(nrf_fstorage_t const *p_fs, uint32_t dest, void const *p_src, uint32_t len, void *p_param);
bool nrf_fstorage_is_busy(nrf_fstorage_t const *p_fs);

/* power / pwr_mgmt / RTC1 */
typedef struct { volatile uint32_t COUNTER; } host_rtc_t;
typedef struct { volatile uint32_t DCDCEN; volatile uint32_t GPREGRET; } host_power_t;
extern host_rtc_t g_host_rtc1;
extern host_power_t g_host_power;
#define NRF_RTC1 (&g_host_rtc1)
#define NRF_POWER (&g_host_power)
#define NRF_POWER_RESETREAS_RESETPIN_MASK 0x1u
#define NRF_POWER_RESETREAS_DOG_MASK      0x2u
#define NRF_POWER_RESETREAS_SREQ_MASK     0x4u
#define NRF_POWER_RESETREAS_LOCKUP_MASK   0x8u
#define NRF_POWER_RESETREAS_OFF_MASK      0x10000u
#define NRF_POWER_RESETREAS_DIF_MASK      0x40000u
uint32_t nrf_power_resetreas_get(void);
void nrf_power_resetreas_clear(uint32_t m);
void NVIC_SystemReset(void);
#ifndef __DSB
#define __DSB() do {} while (0)
#endif
ret_code_t nrf_pwr_mgmt_init(void);
void nrf_pwr_mgmt_run(void);

/* WDT */
typedef uint32_t nrf_drv_wdt_channel_id;
typedef struct { int unused; } nrf_drv_wdt_config_t;
#define NRF_DRV_WDT_DEAFULT_CONFIG { 0 }
ret_code_t nrf_drv_wdt_init(nrf_drv_wdt_config_t const *p_config, void (*handler)(void));
ret_code_t nrf_drv_wdt_channel_alloc(nrf_drv_wdt_channel_id *p_id);
void nrf_drv_wdt_enable(void);
void nrf_drv_wdt_channel_feed(nrf_drv_wdt_channel_id id);

/* log */
#define NRF_LOG_INIT(ts) (0)
#define NRF_LOG_PROCESS() (false)
#define NRF_LOG_DEFAULT_BACKENDS_INIT() do {} while (0)
#endif
