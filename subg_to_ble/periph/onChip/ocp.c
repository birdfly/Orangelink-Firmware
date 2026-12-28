/**
 *@file ocp.c
 *@author Ribin Huang (you@domain.com)
 *@brief 
 *@version 1.0
 *@date 2021-01-05
 *
 *Copyright (c) 2019 - 2020 Fractal Auto Technology Co.,Ltd.
 *All right reserved.
 *
 *This program is free software; you can redistribute it and/or modify
 *it under the terms of the GNU General Public License version 2 as
 *published by the Free Software Foundation.
 *
 */
#include "nrf_log_ctrl.h"
#include "nrf_log.h"
#include "nrf_log_default_backends.h"
#include "nrf_power.h"
#include "nrf_pwr_mgmt.h"
#include "app_timer.h"
#include "nrf_drv_wdt.h"
#include "app_util_platform.h"
#include "nrf_fstorage.h"
#include "nrf_fstorage_sd.h"
#include "boards.h"
#include "kit_log.h"
#include "ocp.h"

#define TAG "OCP"
/*******************************************************************************
 * flash
 ******************************************************************************/ 
#ifndef USER_DEBUG
#if defined(__CC_ARM)
const uint32_t flashProtectSet __attribute__((used, at(0x10001208))) = 0xFFFFFF00;
#else
const uint32_t flashProtectSet __attribute__((used, section(".uicr"))) = 0xFFFFFF00;
#endif
#endif

/* Result of the last fstorage operation; written in SoC event context before fstorage reports
 * idle to thread mode (nrf_fstorage_sd sets IDLE and calls the handler in the same ISR). */
static volatile ret_code_t s_flash_result = NRF_ERROR_INTERNAL;

static void flash_event_handle(nrf_fstorage_evt_t * pEvt)
{
    s_flash_result = pEvt->result;
    if (pEvt->result != NRF_SUCCESS)
    {
        KIT_LOG(TAG, "--> Event received: ERROR while executing an fstorage operation.");
        return;
    }

    switch (pEvt->id)
    {
        case NRF_FSTORAGE_EVT_WRITE_RESULT:
        {
            KIT_LOG(TAG, "--> Event received: wrote %d bytes at address 0x%x.",
                        pEvt->len, pEvt->addr);
        } break;

        case NRF_FSTORAGE_EVT_ERASE_RESULT:
        {
            KIT_LOG(TAG, "--> Event received: erased %d page from address 0x%x.",
                         pEvt->len, pEvt->addr);
        } break;

        default:
            break;
    }
}

NRF_FSTORAGE_DEF(nrf_fstorage_t fstorage) =
{
    /* Set a handler for fstorage events. */
    .evt_handler = flash_event_handle,

    /* These below are the boundaries of the flash space assigned to this instance of fstorage.
     * You must set these manually, even at runtime, before nrf_fstorage_init() is called.
     * The function nrf5_flash_end_addr_get() can be used to retrieve the last address on the
     * last page of flash available to write data. */
    .start_addr = FLASH_START_ADDR,
    .end_addr   = FLASH_END_ADDR,
};

#define FLASH_WAIT_TIMEOUT_MS 6000ULL

/* Returns true if fstorage became idle before FLASH_WAIT_TIMEOUT_MS. */
static bool wait_flash_ready(nrf_fstorage_t const * pFstorage)
{
    uint64_t startMs = Timer_GetCnt();
    uint64_t lastWdtMs = startMs;

    if (nrf_fstorage_is_busy(pFstorage))
    {
        Wdt_FeedMain();
    }

    /* While fstorage is busy, sleep and wait for an event within a bounded
     * timeout while feeding WDT so BLE-busy flash writes do not reset mid-erase. */
    while (nrf_fstorage_is_busy(pFstorage))
    {
        uint64_t now = Timer_GetCnt();
        if ((now - startMs) >= FLASH_WAIT_TIMEOUT_MS)
        {
            KIT_LOG(TAG, "Flash ready wait timeout!");
            return false;
        }
        if ((now - lastWdtMs) >= 1000ULL)
        {
            Wdt_FeedMain();
            lastWdtMs = now;
        }
        nrf_pwr_mgmt_run();
    }
    return true;
}

void Flash_Read(void* pDest, const uint32_t srcAddr, uint32_t len)
{
    memcpy((uint8_t*)pDest, (uint8_t*)srcAddr, len);
}

bool Flash_Write(uint32_t pageAddr, void const * pData, uint32_t len)
{
	/* A previous operation that timed out may still be queued: never stack a new one on it. */
	if (nrf_fstorage_is_busy(&fstorage))
	{
		return false;
	}

	s_flash_result = NRF_ERROR_INTERNAL;
	if (nrf_fstorage_erase(&fstorage, pageAddr, 1, NULL) != NRF_SUCCESS)
	{
		return false;
	}
	if (!wait_flash_ready(&fstorage) || (s_flash_result != NRF_SUCCESS))
	{
		KIT_LOG(TAG, "Flash erase failed, write skipped!");
		return false;
	}

	s_flash_result = NRF_ERROR_INTERNAL;
	if (nrf_fstorage_write(&fstorage, pageAddr, pData, len, NULL) != NRF_SUCCESS)
	{
		return false;
	}
	if (!wait_flash_ready(&fstorage) || (s_flash_result != NRF_SUCCESS))
	{
		KIT_LOG(TAG, "Flash write failed!");
		return false;
	}
	return true;
}

void Flash_Init(void)
{
	uint32_t err = NRF_SUCCESS;
	nrf_fstorage_api_t * pFsApi;

	/* Initialize an fstorage instance using the nrf_fstorage_sd backend.
	 * nrf_fstorage_sd uses the SoftDevice to write to flash. This implementation can safely be
	 * used whenever there is a SoftDevice, regardless of its status (enabled/disabled). */
	pFsApi = &nrf_fstorage_sd;

	err = nrf_fstorage_init(&fstorage, pFsApi, NULL);
	APP_ERROR_CHECK(err);

	/* It is possible to set the start and end addresses of an fstorage instance at runtime.
	 * They can be set multiple times, should it be needed. The helper function below can
	 * be used to determine the last address on the last page of flash memory available to
	 * store data. */
	//(void) nrf5_flash_end_addr_get();
	
	/*
	#ifndef USER_DEBUG
	if((NRF_UICR->APPROTECT & UICR_APPROTECT_PALL_Msk) == (UICR_APPROTECT_PALL_Disabled << UICR_APPROTECT_PALL_Pos)) 
	{
    	NRF_NVMC->CONFIG = (NVMC_CONFIG_WEN_Wen << NVMC_CONFIG_WEN_Pos);
    	
    	while (NRF_NVMC->READY == NVMC_READY_READY_Busy) 
		{
    	}
    	
    	NRF_UICR->APPROTECT = 0xFFFFFF00;
    	
    	while(NRF_NVMC->READY == NVMC_READY_READY_Busy) 
		{
    	}
    	NRF_NVMC->CONFIG = (NVMC_CONFIG_WEN_Ren << NVMC_CONFIG_WEN_Pos);
    	
    	while(NRF_NVMC->READY == NVMC_READY_READY_Busy) 
		{
    	}
    	
    	NVIC_SystemReset();
  	}
	#endif
	*/
}

/*******************************************************************************
 * watch dog
 ******************************************************************************/ 
/* WDT pauses automatically in WFE/sleep (NRFX_WDT_CONFIG_BEHAVIOUR = 8), so it only counts
 * CPU-active time (mostly brief S112 BLE LL ISRs: ~3-16 ms/s -> < 250 ms per 15 s vs 3000 ms
 * timeout, >12x margin). Keep the timer to prevent accumulated LL ISR ticks tripping WDT during
 * long idle BLE connections, while cutting wakeups 10x (57,600/day -> 5,760/day). */
#define WDT_WAKE_INTERVAL_MS 15000

APP_TIMER_DEF(m_wdt_wake_timer);
static nrf_drv_wdt_channel_id wdtChannelId;
static volatile bool m_wdt_feed_due = false;

void wdt_feed(void *pContext)
{
	(void)pContext;
	//feed watch dog
	nrf_drv_wdt_channel_feed(wdtChannelId);
}

static void wdt_wake_timer_handle(void *pContext)
{
	(void)pContext;
	// Only signal main thread mode loop; never blind-feed WDT inside ISR.
	m_wdt_feed_due = true;
}

void Wdt_FeedMain(void)
{
	(void)Timer_GetCnt();
	m_wdt_feed_due = false;
	wdt_feed(NULL);
}

static void wdt_event_handle(void)
{
	//NOTE: The max amount of time we can spend in WDT interrupt is two cycles of 32768[Hz] clock - after that, reset occurs
}

void Wdt_Init(void)
{
    uint32_t err = NRF_SUCCESS;

	//Configure WDT.
    nrf_drv_wdt_config_t config = NRF_DRV_WDT_DEAFULT_CONFIG;
    err = nrf_drv_wdt_init(&config, wdt_event_handle);
    APP_ERROR_CHECK(err);
    err = nrf_drv_wdt_channel_alloc(&wdtChannelId);
    APP_ERROR_CHECK(err);
    nrf_drv_wdt_enable();

    err = app_timer_create(&m_wdt_wake_timer, APP_TIMER_MODE_REPEATED, wdt_wake_timer_handle);
    APP_ERROR_CHECK(err);
    err = app_timer_start(m_wdt_wake_timer, APP_TIMER_TICKS(WDT_WAKE_INTERVAL_MS), NULL);
    APP_ERROR_CHECK(err);
}

/*******************************************************************************
 * power manage
 ******************************************************************************/
void Pwr_MgmtInit(void)
{
    ret_code_t err = NRF_SUCCESS;
	
    err = nrf_pwr_mgmt_init();
    APP_ERROR_CHECK(err);
}

void Pwr_MgmtIdle(void)
{
    if (false == NRF_LOG_PROCESS())
    {
        nrf_pwr_mgmt_run();
    }
}
 
void Pwr_ResetReason(void)
{
	/* Reset reason */
	uint32_t reason = nrf_power_resetreas_get();
	
	if(0 == reason)
	{
		KIT_LOG(TAG, "Reset: NONE.");	
	}
	
	if(0 != (reason & NRF_POWER_RESETREAS_RESETPIN_MASK))
	{
		KIT_LOG(TAG, "Reset: RESETPIN.");
	}
	
	if(0 != (reason & NRF_POWER_RESETREAS_DOG_MASK	))
	{
		KIT_LOG(TAG, "Reset: DOG.");
	}
	
	if(0 != (reason & NRF_POWER_RESETREAS_SREQ_MASK	))
	{
		KIT_LOG(TAG, "Reset: SREQ.");
	}
	
	if(0 != (reason & NRF_POWER_RESETREAS_LOCKUP_MASK	))
	{
		KIT_LOG(TAG, "Reset: LOCKUP.");
	}
	
	if(0 != (reason & NRF_POWER_RESETREAS_OFF_MASK	))
	{
		KIT_LOG(TAG, "Reset: OFF.");
	}
		
	if(0 != (reason & NRF_POWER_RESETREAS_DIF_MASK	))
	{
		KIT_LOG(TAG, "Reset: DIF.");
	}
	
	nrf_power_resetreas_clear(reason);
}

/*******************************************************************************
 * nrf log
 ******************************************************************************/
uint32_t get_rtc_cnt(void)
{	 
	return NRF_RTC1->COUNTER;
}

void Log_Init(void)
{
	ret_code_t err = NRF_SUCCESS;
	
	err = NRF_LOG_INIT(get_rtc_cnt);
	APP_ERROR_CHECK(err);

	NRF_LOG_DEFAULT_BACKENDS_INIT();
}

/*******************************************************************************
 * timer (64-bit monotonic RTC1 ms clock; TIMER1 removed)
 ******************************************************************************/
#define RTC1_MAX_COUNTER 0x01000000ULL

static uint32_t s_rtc_last = 0;
static uint64_t s_rtc_high = 0;

void Timer_Init(void)
{
    CRITICAL_REGION_ENTER();
    s_rtc_last = NRF_RTC1->COUNTER & 0x00FFFFFFUL;
    s_rtc_high = 0;
    CRITICAL_REGION_EXIT();
}

uint64_t Timer_GetCnt(void)
{
    uint32_t now;
    uint64_t ticks64;

    CRITICAL_REGION_ENTER();
    now = NRF_RTC1->COUNTER & 0x00FFFFFFUL;
    if (now < s_rtc_last)
    {
        s_rtc_high += RTC1_MAX_COUNTER;
    }
    s_rtc_last = now;
    ticks64 = s_rtc_high + (uint64_t)now;
    CRITICAL_REGION_EXIT();

    return (ticks64 * 1000ULL) >> 15;
}

/*******************************************************************************
 * rtc
 ******************************************************************************/
void Rtc_Init(void)
{
    ret_code_t err = NRF_SUCCESS;
	
	err = app_timer_init();
    APP_ERROR_CHECK(err);
}

/*******************************************************************************
 * dcdc
 ******************************************************************************/
void Dcdc_Enable(void)//must
{	 
	NRF_POWER->DCDCEN = 1;
}

/*******************************************************************************
 * Pure-OTA early-boot rescue guard & zero-stack fault handlers
 ******************************************************************************/
#define OTA_BOOT_GUARD_MAGIC      ((uint32_t)0x4F524744U) /* "ORGD" */
#define OTA_BOOT_GUARD_MAGIC_INV  ((uint32_t)(~OTA_BOOT_GUARD_MAGIC))
#define OTA_BOOT_GUARD_ARMED_VAL  0xA5A55A5AUL
#define OTA_BOOT_GUARD_MAX_STRIKE 3U
#define OTA_DFU_GPREGRET_START    0xB1UL

typedef struct
{
    uint32_t magic;
    uint32_t magic_inv;
    uint32_t strike_cnt;
    uint32_t boot_armed;
} ota_boot_guard_t;

#if defined(__arm__) || defined(__thumb__)
static ota_boot_guard_t s_ota_boot_guard __attribute__((section(".noinit"), used));
#else
static ota_boot_guard_t s_ota_boot_guard;
#endif

void OtaBootGuard_EarlyCheck(void)
{
    uint32_t reas = nrf_power_resetreas_get();
    uint32_t fault_mask = NRF_POWER_RESETREAS_SREQ_MASK |
                          NRF_POWER_RESETREAS_DOG_MASK |
                          NRF_POWER_RESETREAS_LOCKUP_MASK;

    if ((s_ota_boot_guard.magic != OTA_BOOT_GUARD_MAGIC) ||
        (s_ota_boot_guard.magic_inv != OTA_BOOT_GUARD_MAGIC_INV) ||
        (reas == 0U))
    {
        s_ota_boot_guard.magic      = OTA_BOOT_GUARD_MAGIC;
        s_ota_boot_guard.magic_inv  = OTA_BOOT_GUARD_MAGIC_INV;
        s_ota_boot_guard.strike_cnt = 0U;
        s_ota_boot_guard.boot_armed = 0U;
    }
    else if ((s_ota_boot_guard.boot_armed == OTA_BOOT_GUARD_ARMED_VAL) &&
             ((reas & fault_mask) != 0U))
    {
        s_ota_boot_guard.strike_cnt++;
        if (s_ota_boot_guard.strike_cnt >= OTA_BOOT_GUARD_MAX_STRIKE)
        {
            s_ota_boot_guard.strike_cnt = 0U;
            s_ota_boot_guard.boot_armed = 0U;
            nrf_power_resetreas_clear(reas);
            /* Called before SoftDevice enable so direct GPREGRET write has no MWU/SVC hazard. */
            NRF_POWER->GPREGRET = OTA_DFU_GPREGRET_START;
            __DSB();
            NVIC_SystemReset();
            return;
        }
    }

    s_ota_boot_guard.boot_armed = OTA_BOOT_GUARD_ARMED_VAL;
}

void OtaBootGuard_MarkHealthy(void)
{
    if (s_ota_boot_guard.boot_armed != 0U)
    {
        s_ota_boot_guard.boot_armed = 0U;
        s_ota_boot_guard.strike_cnt = 0U;
    }
}

void OtaBootGuard_Disarm(void)
{
    s_ota_boot_guard.boot_armed = 0U;
    s_ota_boot_guard.strike_cnt = 0U;
}

#if defined(__arm__) || defined(__thumb__)
/* Zero-stack fault handlers: trigger immediate SYSRESETREQ without pushing to a possibly
 * overflowed MSP, so early faults never hang forever and feed OtaBootGuard_EarlyCheck(). */
__attribute__((naked)) void HardFault_Handler(void)
{
    __asm volatile (
        "ldr r0, =0xE000ED0C\n"
        "ldr r1, =0x05FA0004\n"
        "str r1, [r0]\n"
        "dsb\n"
        "b .\n"
    );
}

__attribute__((alias("HardFault_Handler"))) void MemoryManagement_Handler(void);
__attribute__((alias("HardFault_Handler"))) void BusFault_Handler(void);
__attribute__((alias("HardFault_Handler"))) void UsageFault_Handler(void);
#endif


