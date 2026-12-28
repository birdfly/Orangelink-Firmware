/**
 *@file app_subg.c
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
#include <string.h>
#include "app_timer.h"
#include "rf69.h"
#include "rf69_regisers.h"
#include "app_subg.h"
#include "app_ble.h"
#include "kit_delay.h"
#include "kit_log.h"
#include "ocp.h"

#define RF_MODULE_FIFO_SIZE			66
#define WAIT_FIFO_NOT_FULL_TIMEOUT	100//ms
#define TX_TIMEOUT				 	150

#define RX_PAYLAOD_LEN_MINIMED722 	107
#define RX_PAYLAOD_LEN_OMNIPOD		80
#define RX_DEFAULT_TIMEOUT_MS		60000U

#define TX_BUF_SIZE 				255
#define OMNIPOD_433_FREQ_OFFSET_HZ	(-3000)

#define TAG "SUB"

static uint16_t rxPktCnt = 0;
static uint16_t txPktCnt = 0;
static int rxPktRssi = -140;
/* Set from SoftDevice event context (Aps_PutCmd/Fct_PutReq/disconnect), polled by thread-mode RF loops. */
static volatile bool cmdIntFlag = false;
static eSubgMode_t subgMode = SUBG_MODE_MINIMED_NAS;
static uint32_t s_configured_freq_hz[3] = {0, 0, 0};
static uint8_t txBuf[TX_BUF_SIZE] = {0};
static uint8_t txBufLen;

static uint8_t pktLen;
uint16_t preambleWord;
static uint16_t preambleExtendMs;
static uint64_t s_txStartMs;
static uint64_t s_txLastWdtMs;

APP_TIMER_DEF(m_subg_rx_poll_timer);
static bool s_rx_poll_timer_created = false;
static bool s_rx_poll_timer_active = false;

static void subg_rx_poll_timer_handle(void *p_context)
{
	(void)p_context;
	/* Periodic 2 ms RTC1/SWI0 interrupt wakes sd_app_evt_wait() during idle RX listen. */
}

static void subg_rx_idle_wait(uint64_t remainingMs)
{
	if (s_rx_poll_timer_active && remainingMs > 2ULL &&
	    !cmdIntFlag && Ble_GetState() == BLE_STATE_CONNECTED)
	{
		/* Disable SPIM0 so nRF52810 releases HFCLK/EasyDMA (~4 mA saved) and stops 4 MHz
		 * SPI clock harmonics (108x=432 MHz, 217x=868 MHz, 229x=916 MHz) during weak-signal RX.
		 * The 66 B RFM69 hardware FIFO buffers 13 ms (Omnipod) / 32 ms (Minimed) >> 2 ms slice. */
		Rf69_SpiSleep();
		if (!cmdIntFlag && Ble_GetState() == BLE_STATE_CONNECTED)
		{
			Pwr_MgmtIdle();
		}
		Rf69_SpiWake();
	}
	else
	{
		Kit_DelayUs(150);
	}
}

/* One check for every TX wait step: abort on interrupt/disconnect, abort once the per-command
 * ceiling SUBG_TX_MAX_DURATION_MS is reached, otherwise feed the WDT at most once per second.
 * Feeding stops exactly where the abort starts, so an accepted command can never starve the WDT. */
static eSubgTxStatus_t tx_guard(void)
{
	uint64_t now = Timer_GetCnt();

	if(cmdIntFlag || Ble_GetState() != BLE_STATE_CONNECTED)
	{
		return SUBG_TX_INT;
	}
	if((now - s_txStartMs) >= SUBG_TX_MAX_DURATION_MS)
	{
		return SUBG_TX_OVER_BUDGET;
	}
	if((now - s_txLastWdtMs) >= 1000ULL)
	{
		wdt_feed(NULL);
		s_txLastWdtMs = now;
	}
	return SUBG_TX_OK;
}

/* Re-arm the RFM69 packet engine. With AutoRxRestart OFF a false sync locks the engine on a
 * fixed-length noise "packet"; clearing the FIFO alone does not make it search for sync again. */
static bool rx_restart(eRf69Dev_t dev)
{
	Rf69_SetMode(dev, RF69_MODE_STANDBY);
	Rf69_ClearFifo(dev);
	Rf69_SetMode(dev, RF69_MODE_RX);
	return !Rf69_IsRecoveryNeeded(dev);
}

static bool wait_fifo_not_full(eRf69Dev_t dev) 
{
	uint16_t cnt;
	
	for(cnt = 0; cnt < WAIT_FIFO_NOT_FULL_TIMEOUT; cnt++) 
	{
		if(!Rf69_IsFifoFull(dev)) 
		{
			return true;
		}
		Kit_DelayMs(1);
	}
	//KIT_LOG(TAG, "Wait fifo not full timeout!");
	
	return false;
}

static bool wait_tx_done(eRf69Dev_t dev)
{
	if(!Rf69_WaitPacketSent(dev, TX_TIMEOUT))
	{
		uint16_t cnt;
		for (cnt = 0; cnt < TX_TIMEOUT; cnt++) 
		{
			if(Rf69_IsFifoEmpty(dev))
			{
				return true;
			}
			Kit_DelayMs(1);
		}
		return false;
	}
	return true;
}

/* A single Minimed packet is hardware-bounded (<= 255 B at 16.384 kbps plus <= 400 ms of waits). */
static eSubgTxStatus_t minimed_tx(void)
{
	uint16_t txCnt = 0;
	uint8_t zeroByte = 0x00;
	
	Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_STANDBY);
	Rf69_ClearFifo(RF69_DEV_FREQ916N868);
	
	txCnt = (txBufLen < RF_MODULE_FIFO_SIZE) ? txBufLen : RF_MODULE_FIFO_SIZE;
	Rf69_XmitBuf(RF69_DEV_FREQ916N868, txBuf, txCnt);
	Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_TX);
	if(Rf69_IsRecoveryNeeded(RF69_DEV_FREQ916N868))
	{
		return SUBG_TX_HW_ERROR;
	}
		
	while(txCnt < txBufLen) 
	{	
		if(!wait_fifo_not_full(RF69_DEV_FREQ916N868)) 
		{
			return SUBG_TX_HW_ERROR;
		}
		Rf69_XmitByte(RF69_DEV_FREQ916N868, txBuf[txCnt]);
		txCnt++;
	}
	
	if(!wait_fifo_not_full(RF69_DEV_FREQ916N868))
	{
		return SUBG_TX_HW_ERROR;
	}
	Rf69_XmitByte(RF69_DEV_FREQ916N868, zeroByte);
	
	//Rely on the sequencer to end Transmit mode after PacketSent is triggered.
	return wait_tx_done(RF69_DEV_FREQ916N868) ? SUBG_TX_OK : SUBG_TX_HW_ERROR;
}

/* Omnipod frame = A5 5A | payload | FF, generated on the fly from txBuf (no 255 B stack copy). */
static uint8_t omnipod_frame_byte(uint16_t idx, uint16_t payloadLen)
{
	if (idx == 0U)
	{
		return 0xa5;
	}
	if (idx == 1U)
	{
		return 0x5a;
	}
	if (idx < (uint16_t)(payloadLen + 2U))
	{
		return txBuf[idx - 2U];
	}
	return 0xff;
}

static eSubgTxStatus_t omnipod_tx(void)
{
	bool flag = false;
	uint32_t timeCnt = 0;
	uint16_t txCnt = 0;
	uint16_t txLen = 0;
	eSubgTxStatus_t status;
	uint8_t pByte0 = (preambleWord != 0) ? (uint8_t)(preambleWord >> 8) : 0x66U;
	uint8_t pByte1 = (preambleWord != 0) ? (uint8_t)(preambleWord & 0xFFU) : 0x65U;
	uint16_t safeLen = txBufLen;
	uint64_t waitStart;
	
	if(safeLen > (uint16_t)(TX_BUF_SIZE - 3U))
	{
		safeLen = (uint16_t)(TX_BUF_SIZE - 3U);
	}
	
	txLen = (uint16_t)(safeLen + 3U);
	
	Rf69_ClearFifo(RF69_DEV_FREQ433);
	
	uint16_t fillGuard = 0;
	while(!Rf69_IsFifoFull(RF69_DEV_FREQ433) && fillGuard < RF_MODULE_FIFO_SIZE)
	{
		if(!flag)
		{
			Rf69_XmitByte(RF69_DEV_FREQ433, pByte0);
			flag = true;
		}
		else
		{
			Rf69_XmitByte(RF69_DEV_FREQ433, pByte1);
			flag = false;
		}
		fillGuard++;
	}
	
	Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_TX);
	if(Rf69_IsRecoveryNeeded(RF69_DEV_FREQ433))
	{
		return SUBG_TX_HW_ERROR;
	}
	timeCnt = (uint32_t)Timer_GetCnt();
	
	while(((uint32_t)Timer_GetCnt() - timeCnt) < preambleExtendMs) 
	{
		status = tx_guard();
		if(status != SUBG_TX_OK)
		{
			return status;
		}
		if(!Rf69_IsFifoOverThreshold(RF69_DEV_FREQ433))
		{
			fillGuard = 0;
			while(!Rf69_IsFifoFull(RF69_DEV_FREQ433) && fillGuard < RF_MODULE_FIFO_SIZE)
			{
				if(!flag)
				{
					Rf69_XmitByte(RF69_DEV_FREQ433, pByte0);
					flag = true;
				}
				else
				{
					Rf69_XmitByte(RF69_DEV_FREQ433, pByte1);
					flag = false;
				}
				fillGuard++;
			}
		}
		Kit_DelayMs(1);
	}
	
	waitStart = Timer_GetCnt();
	while (txCnt < txLen) 
	{
		status = tx_guard();
		if(status != SUBG_TX_OK)
		{
			return status;
		}
		if(!Rf69_IsFifoFull(RF69_DEV_FREQ433))
		{
			if((txCnt == 0) && flag)
			{
				Rf69_XmitByte(RF69_DEV_FREQ433, pByte1);
				flag = false;
			}
			else
			{
				Rf69_XmitByte(RF69_DEV_FREQ433, omnipod_frame_byte(txCnt, safeLen));
				txCnt++;
			}
			waitStart = Timer_GetCnt();
		}
		else
		{
			if((Timer_GetCnt() - waitStart) >= WAIT_FIFO_NOT_FULL_TIMEOUT)
			{
				return SUBG_TX_HW_ERROR;
			}
			Kit_DelayMs(1);
		}
	}
		
	waitStart = Timer_GetCnt();
	while(!Rf69_IsFifoEmpty(RF69_DEV_FREQ433))
	{
		if((Timer_GetCnt() - waitStart) >= TX_TIMEOUT)
		{
			return SUBG_TX_HW_ERROR;
		}
		Kit_DelayMs(1);
	}
	Kit_DelayUs(250);
	return SUBG_TX_OK;
}

void Subg_SaveRfState(stSubgRfState_t *pState)
{
	if (pState == NULL)
	{
		return;
	}
	pState->mode = subgMode;
	pState->freqHz = (subgMode <= SUBG_MODE_MINIMED_WWL) ? s_configured_freq_hz[subgMode] : 0;
}

/* Re-apply a saved mode: register table for the mode, then the custom frequency (if any).
 * If the chip is still not ready the frequency is kept so the next recovery re-applies it. */
void Subg_RestoreRfState(const stSubgRfState_t *pState)
{
	eRf69Dev_t dev;

	if (pState == NULL || pState->mode > SUBG_MODE_MINIMED_WWL)
	{
		return;
	}
	subgMode = pState->mode;
	dev = (subgMode == SUBG_MODE_OMNIPOD) ? RF69_DEV_FREQ433 : RF69_DEV_FREQ916N868;

	Subg_CfgRf();
	if (pState->freqHz != 0)
	{
		if (Rf69_IsRecoveryNeeded(dev))
		{
			s_configured_freq_hz[subgMode] = pState->freqHz;
		}
		else
		{
			Subg_SetFreq(pState->freqHz);
		}
	}
}

static void subg_recover_rf(void)
{
	stSubgRfState_t state;

	Subg_SaveRfState(&state);
	Subg_RestoreRfState(&state);
}

static eSubgRxStatus_t minimed_rx(uint8_t *pBuf, uint8_t maxLen, uint8_t* pRxLen, uint32_t timeout) 
{	
	uint8_t rxCnt = 0;
	uint8_t rxByteTmp = 0;
	uint8_t rxLimit = (maxLen < RX_PAYLAOD_LEN_MINIMED722) ? maxLen : RX_PAYLAOD_LEN_MINIMED722;
	uint64_t timeStart = 0;
	uint32_t effectiveTimeout = (timeout > 0) ? timeout : RX_DEFAULT_TIMEOUT_MS;
	uint64_t lastWdtMs = 0;
	 		
	*pRxLen = 0;
	Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_STANDBY);
	Rf69_ClearFifo(RF69_DEV_FREQ916N868);
	Rf69_SetPayloadLen(RF69_DEV_FREQ916N868, RX_PAYLAOD_LEN_MINIMED722);
	Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_RX);
	if(Rf69_IsRecoveryNeeded(RF69_DEV_FREQ916N868))
	{
		return SUBG_RX_INT;
	}
	
	timeStart = Timer_GetCnt();
	lastWdtMs = timeStart;

	while(1)
	{
		uint64_t now = Timer_GetCnt();
		if(cmdIntFlag || Ble_GetState() != BLE_STATE_CONNECTED)
		{
			return SUBG_RX_INT;
		}
		if((now - timeStart) >= effectiveTimeout)
		{
			return SUBG_RX_TIMEOUT;
		}
		if((now - lastWdtMs) >= 1000ULL && (now - timeStart) < WDT_LOOP_FEED_MAX_MS)
		{
			wdt_feed(NULL);
			lastWdtMs = now;
		}

		bool pktEnd = false;
		bool needRestart = false;
		bool payloadReadySeen = false;
		uint8_t drainLeft = 0;
		uint8_t irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ916N868);
		for (;;)
		{
			while ((irq2 & RF_IRQFLAGS2_FIFONOTEMPTY) != 0U)
			{
				rxByteTmp = Rf69_RcvByte(RF69_DEV_FREQ916N868);

				if (rxByteTmp == 0)
				{
					if (rxCnt == 0)
					{
						/* Noise before any payload byte: re-arm the packet engine and keep listening. */
						needRestart = true;
						break;
					}
					KIT_LOG(TAG, "Rx byte = 0, break!");
					pktEnd = true;
					break;
				}
				else if (rxCnt < rxLimit)
				{
					pBuf[rxCnt++] = rxByteTmp;
				}

				if (rxCnt >= rxLimit)
				{
					KIT_LOG(TAG, "Rx len >= max len, break!");
					pktEnd = true;
					break;
				}
				irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ916N868);
			}

			if (needRestart || pktEnd)
			{
				break;
			}
			if ((irq2 & RF_IRQFLAGS2_FIFOOVERRUN) != 0U)
			{
				/* Overrun corrupted mid-frame or wedged fixed-length counter: discard and re-arm. */
				rxCnt = 0;
				needRestart = true;
				break;
			}
			if (!payloadReadySeen && (irq2 & RF_IRQFLAGS2_PAYLOADREADY) != 0U)
			{
				/* RFM69 fixed-length mode can assert PAYLOADREADY a few us before FIFONOTEMPTY
				 * reflects the final byte (#107). Poll briefly (<= 500 us) to drain tail byte(s). */
				payloadReadySeen = true;
				drainLeft = 10U;
			}
			if (drainLeft > 0U)
			{
				drainLeft--;
				Kit_DelayUs(50);
				irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ916N868);
				continue;
			}
			if (payloadReadySeen)
			{
				if (rxCnt > 0)
				{
					pktEnd = true;
				}
				else
				{
					needRestart = true;
				}
			}
			break;
		}

		if (needRestart)
		{
			if (!rx_restart(RF69_DEV_FREQ916N868))
			{
				return SUBG_RX_INT;
			}
			continue;
		}
		if (!pktEnd)
		{
			if (rxCnt == 0)
			{
				subg_rx_idle_wait(effectiveTimeout - (now - timeStart));
			}
			else
			{
				/* Mid-packet (488 us/byte at 16.384 kbps): short pause cuts SPI EMI. */
				Kit_DelayUs(150);
			}
			continue;
		}

		// Remove spurious final byte consisting of just one or two high bits.
		// Odd-length 4b6b packets (raw len % 3 == 2, including 7 B -> 11 B and 71 B -> 107 B)
		// carry the final CRC8 nibble in the top 4 bits of the last byte (0xC/0xF + 0000 OOK tail = 0xC0),
		// so never strip them.
		if (rxCnt > 0 && (rxCnt % 3U) != 2U)
		{
			uint8_t b = pBuf[rxCnt - 1];
			if (b == 0x80 || b == 0xC0)
			{
				KIT_LOG(TAG, "End-of-packet glitch 0x%02x.", b >> 6);
				rxCnt--;
			}
		}

		if (rxCnt > 0)
		{
			rxPktCnt++;
			rxPktRssi = Rf69_ReadRssi(RF69_DEV_FREQ916N868, false);
			*pRxLen = rxCnt;
			return SUBG_RX_OK;
		}

		/* Only an end-of-packet glitch was received: keep listening for the remaining timeout. */
		if (!rx_restart(RF69_DEV_FREQ916N868))
		{
			return SUBG_RX_INT;
		}
	}
}

static eSubgRxStatus_t omnipod_rx(uint8_t *pBuf, uint8_t maxLen, uint8_t* pRxLen, uint32_t timeout, uint8_t usePktLen) 
{	
	uint8_t rxCnt = 0;
	uint8_t rxByteTmp = 0;
	uint8_t rxLimit = (maxLen < RX_PAYLAOD_LEN_OMNIPOD) ? maxLen : RX_PAYLAOD_LEN_OMNIPOD;
	uint64_t timeStart = 0;
	uint32_t effectiveTimeout = (timeout > 0) ? timeout : RX_DEFAULT_TIMEOUT_MS;
	uint64_t lastWdtMs = 0;

	*pRxLen = 0;
	Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_STANDBY);
	Rf69_ClearFifo(RF69_DEV_FREQ433);
	Rf69_SetSyncOnOff(RF69_DEV_FREQ433, true);
	Rf69_SetPayloadLen(RF69_DEV_FREQ433, RX_PAYLAOD_LEN_OMNIPOD);
	Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_RX);
	if(Rf69_IsRecoveryNeeded(RF69_DEV_FREQ433))
	{
		return SUBG_RX_INT;
	}
	
	timeStart = Timer_GetCnt();
	lastWdtMs = timeStart;

	while(1)
	{
		uint64_t now = Timer_GetCnt();
		if(cmdIntFlag || Ble_GetState() != BLE_STATE_CONNECTED)
		{
			return SUBG_RX_INT;
		}
		if((now - timeStart) >= effectiveTimeout)
		{
			return SUBG_RX_TIMEOUT;
		}
		if((now - lastWdtMs) >= 1000ULL && (now - timeStart) < WDT_LOOP_FEED_MAX_MS)
		{
			wdt_feed(NULL);
			lastWdtMs = now;
		}

		bool pktEnd = false;
		bool needRestart = false;
		bool payloadReadySeen = false;
		uint8_t drainLeft = 0;
		uint8_t irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ433);
		for (;;)
		{
			while ((irq2 & RF_IRQFLAGS2_FIFONOTEMPTY) != 0U)
			{
				rxByteTmp = Rf69_RcvByte(RF69_DEV_FREQ433);

				if ((rxByteTmp >> 6) == 0x03 || (rxByteTmp >> 6) == 0)
				{
					if (rxCnt == 0)
					{
						/* Noise before any payload byte: re-arm the packet engine and keep listening. */
						needRestart = true;
						break;
					}
					else
					{
						KIT_LOG(TAG, "Rx byte = 0xf or 0x0, break!");
						pktEnd = true;
						break;
					}
				}
				else if (rxCnt < rxLimit)
				{
					pBuf[rxCnt++] = rxByteTmp;
				}

				if (rxCnt >= rxLimit)
				{
					KIT_LOG(TAG, "Rx len >= max len, break!");
					pktEnd = true;
					break;
				}
				// Check for end of packet
				if (usePktLen && pktLen > 0 && rxCnt == pktLen)
				{
					KIT_LOG(TAG, "Rx len = pkt_len, break!");
					pktEnd = true;
					break;
				}
				irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ433);
			}

			if (needRestart || pktEnd)
			{
				break;
			}
			if ((irq2 & RF_IRQFLAGS2_FIFOOVERRUN) != 0U)
			{
				rxCnt = 0;
				needRestart = true;
				break;
			}
			if (!payloadReadySeen && (irq2 & RF_IRQFLAGS2_PAYLOADREADY) != 0U)
			{
				/* RFM69 fixed-length mode can assert PAYLOADREADY a few us before FIFONOTEMPTY
				 * reflects the final byte (#80). Poll briefly (<= 300 us) to drain tail byte(s). */
				payloadReadySeen = true;
				drainLeft = 6U;
			}
			if (drainLeft > 0U)
			{
				drainLeft--;
				Kit_DelayUs(50);
				irq2 = Rf69_ReadIrqFlags2(RF69_DEV_FREQ433);
				continue;
			}
			if (payloadReadySeen)
			{
				if (rxCnt > 0)
				{
					pktEnd = true;
				}
				else
				{
					needRestart = true;
				}
			}
			break;
		}

		if (needRestart)
		{
			if (!rx_restart(RF69_DEV_FREQ433))
			{
				return SUBG_RX_INT;
			}
			continue;
		}
		if (pktEnd)
		{
			break;
		}
		if (rxCnt == 0)
		{
			subg_rx_idle_wait(effectiveTimeout - (now - timeStart));
		}
		else
		{
			/* Mid-packet (197 us/byte at 40.625 kbps): short pause cuts SPI EMI. */
			Kit_DelayUs(80);
		}
	}
	
	if (rxCnt > 0) 
	{
		rxPktCnt++;
		rxPktRssi = Rf69_ReadRssi(RF69_DEV_FREQ433, false);
		*pRxLen = rxCnt;
		return SUBG_RX_OK;
	}

	return SUBG_RX_TIMEOUT;
}

static eSubgTxStatus_t rf_tx_start(void)
{
	txPktCnt++;
	
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			return omnipod_tx();
			
		case SUBG_MODE_MINIMED_NAS:
		case SUBG_MODE_MINIMED_WWL:
			return minimed_tx();
			
		default:
			return SUBG_TX_HW_ERROR;
	}
}

static void rf_stop(void)
{
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_SLEEP);
			break;
			
		case SUBG_MODE_MINIMED_NAS:
		case SUBG_MODE_MINIMED_WWL:
			Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_SLEEP);
			break;
			
		default:
			break;
	}
}

void Subg_SetMode(eSubgMode_t mode) 
{
	subgMode = mode;	
}

eSubgMode_t Subg_GetMode(void) 
{
	return subgMode;	
}

bool Subg_TxWithinBudget(uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt)
{
	/* Host-requested waiting time only; packet airtime is hardware-bounded per packet and the
	 * same SUBG_TX_MAX_DURATION_MS is enforced at run time by tx_guard(). */
	uint32_t waitMs = (uint32_t)repeatCnt * (uint32_t)repeatIntvl;

	if (subgMode == SUBG_MODE_OMNIPOD)
	{
		waitMs += ((uint32_t)repeatCnt + 1U) * (uint32_t)preambleExt;
	}
	return waitMs < SUBG_TX_MAX_DURATION_MS;
}

static eSubgTxStatus_t subg_send_pkt_internal(uint8_t *pBuf, uint16_t len, uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt, bool keepStandby)
{
	uint16_t sendCnt = 0;
	uint16_t totalSendCnt = repeatCnt + 1;
	eSubgTxStatus_t status = SUBG_TX_OK;
	eRf69Dev_t dev = (subgMode == SUBG_MODE_OMNIPOD) ? RF69_DEV_FREQ433 : RF69_DEV_FREQ916N868;

	if(cmdIntFlag || Ble_GetState() != BLE_STATE_CONNECTED)
	{
		return SUBG_TX_INT;
	}
	if(subgMode == SUBG_MODE_OMNIPOD)
	{
		if(len > (TX_BUF_SIZE - 3U))
		{
			len = (TX_BUF_SIZE - 3U);
		}
	}
	else if(len > (TX_BUF_SIZE - 1U))
	{
		len = (TX_BUF_SIZE - 1U);
	}
	
	memcpy(txBuf, pBuf, len);
	txBufLen = (uint8_t)len;
	preambleExtendMs = preambleExt;
	s_txStartMs = Timer_GetCnt();
	s_txLastWdtMs = s_txStartMs;

	Rf69_SpiWake();
	
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			KIT_LOG(TAG, "433 tx setup.");
			Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_STANDBY);
			Rf69_SetSyncOnOff(RF69_DEV_FREQ433, false);
			Rf69_SetUnlimitedLenPkt(RF69_DEV_FREQ433);
			Rf69_SetPreambleSize(RF69_DEV_FREQ433, 0);
			break;
			
		case SUBG_MODE_MINIMED_NAS:
			KIT_LOG(TAG, "916 tx setup.");
			Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_STANDBY);
			Rf69_SetOokBw200khz(RF69_DEV_FREQ916N868);
			Rf69_SetPayloadLen(RF69_DEV_FREQ916N868, (uint8_t)(len + 1U));
			break;
			
		case SUBG_MODE_MINIMED_WWL:
			KIT_LOG(TAG, "868 tx setup.");
			Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_STANDBY);
			Rf69_SetOokBw250khz(RF69_DEV_FREQ916N868);
			Rf69_SetPayloadLen(RF69_DEV_FREQ916N868, (uint8_t)(len + 1U));
			break;

		default:
			break;
	}
	if(Rf69_IsRecoveryNeeded(dev))
	{
		status = SUBG_TX_HW_ERROR;
	}
	
	while(status == SUBG_TX_OK && sendCnt < totalSendCnt)
	{
		if (sendCnt > 0 && repeatIntvl > 0)
		{
			uint64_t waitStart = Timer_GetCnt();
			while((Timer_GetCnt() - waitStart) < repeatIntvl)
			{
				status = tx_guard();
				if(status != SUBG_TX_OK)
				{
					break;
				}
				Kit_DelayMs(1);
			}
			if(status != SUBG_TX_OK)
			{
				break;
			}
		}
		status = tx_guard();
		if(status != SUBG_TX_OK)
		{
			break;
		}
		status = rf_tx_start();
		sendCnt++;
	}
	
	if(keepStandby && status == SUBG_TX_OK)
	{
		Rf69_SetMode(dev, RF69_MODE_STANDBY);
	}
	else
	{
		rf_stop();
	}
	if(Rf69_ConsumeRecoveryNeeded(dev))
	{
		subg_recover_rf();
		if(status == SUBG_TX_OK)
		{
			status = SUBG_TX_HW_ERROR;
		}
	}
	Rf69_SpiSleep();
	
	KIT_LOG(TAG, "Tx done: %d!", status);
	return status;
}

eSubgTxStatus_t Subg_SendPkt(uint8_t *pBuf, uint16_t len, uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt)
{
	return subg_send_pkt_internal(pBuf, len, repeatCnt, repeatIntvl, preambleExt, false);
}

eSubgTxStatus_t Subg_SendPktKeepAwake(uint8_t *pBuf, uint16_t len, uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt)
{
	return subg_send_pkt_internal(pBuf, len, repeatCnt, repeatIntvl, preambleExt, true);
}

void Subg_Sleep(void)
{
	rf_stop();
}

eSubgRxStatus_t Subg_GetPkt(uint8_t *pRxBuf, uint8_t maxLen, uint8_t *pRxLen, uint32_t timeout, uint8_t usePktLen) 
{
	eSubgRxStatus_t result;

	if (pRxLen == NULL)
	{
		return SUBG_RX_INT;
	}
	*pRxLen = 0;
	if (pRxBuf == NULL || maxLen == 0 || cmdIntFlag || Ble_GetState() != BLE_STATE_CONNECTED)
	{
		return SUBG_RX_INT;
	}

	if (s_rx_poll_timer_created)
	{
		s_rx_poll_timer_active = (app_timer_start(m_subg_rx_poll_timer, APP_TIMER_TICKS(2), NULL) == NRF_SUCCESS);
	}
	Rf69_SpiWake();
	
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			result = omnipod_rx(pRxBuf, maxLen, pRxLen, timeout, usePktLen);
			break;
			
		case SUBG_MODE_MINIMED_NAS:
		case SUBG_MODE_MINIMED_WWL:
			result = minimed_rx(pRxBuf, maxLen, pRxLen, timeout);
			break;
			
		default:
			result = SUBG_RX_TIMEOUT;
			break;
	}
	rf_stop();
	if(Rf69_ConsumeRecoveryNeeded((subgMode == SUBG_MODE_OMNIPOD) ? RF69_DEV_FREQ433 : RF69_DEV_FREQ916N868))
	{
		subg_recover_rf();
	}
	Rf69_SpiSleep();
	if (s_rx_poll_timer_active)
	{
		(void)app_timer_stop(m_subg_rx_poll_timer);
		s_rx_poll_timer_active = false;
	}
	
	return result;
}

void Subg_SetFreq(uint32_t freqHz) 
{
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			s_configured_freq_hz[SUBG_MODE_OMNIPOD] = freqHz;
			Rf69_SetFreq(RF69_DEV_FREQ433, (uint32_t)((int32_t)freqHz + OMNIPOD_433_FREQ_OFFSET_HZ));
			break;
			
		case SUBG_MODE_MINIMED_NAS:
			s_configured_freq_hz[SUBG_MODE_MINIMED_NAS] = freqHz;
			Rf69_SetFreq(RF69_DEV_FREQ916N868, freqHz);
			break;

		case SUBG_MODE_MINIMED_WWL:
			s_configured_freq_hz[SUBG_MODE_MINIMED_WWL] = freqHz;
			Rf69_SetFreq(RF69_DEV_FREQ916N868, freqHz);//868388000
			break;
			
		default:
			break;
	}
}

void Subg_CfgRf(void)
{	
	switch(subgMode)
	{
		case SUBG_MODE_OMNIPOD:
			s_configured_freq_hz[SUBG_MODE_OMNIPOD] = 0;
			Rf69_DevParaCfg(RF69_DEV_FREQ433, RF69_FREQ_433);
			Rf69_SetMode(RF69_DEV_FREQ916N868, RF69_MODE_SLEEP);
			break;
			
		case SUBG_MODE_MINIMED_NAS:
			s_configured_freq_hz[SUBG_MODE_MINIMED_NAS] = 0;
			Rf69_DevParaCfg(RF69_DEV_FREQ916N868, RF69_FREQ_916);
			Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_SLEEP);
			break;

		case SUBG_MODE_MINIMED_WWL:
			s_configured_freq_hz[SUBG_MODE_MINIMED_WWL] = 0;
			Rf69_DevParaCfg(RF69_DEV_FREQ916N868, RF69_FREQ_868);
			Rf69_SetMode(RF69_DEV_FREQ433, RF69_MODE_SLEEP);
			break;
			
		default:
			break;
	}
}

void Subg_Init(void)
{
	if (!s_rx_poll_timer_created)
	{
		if (app_timer_create(&m_subg_rx_poll_timer, APP_TIMER_MODE_REPEATED, subg_rx_poll_timer_handle) == NRF_SUCCESS)
		{
			s_rx_poll_timer_created = true;
		}
	}
	Rf69_Init();
	Rf69_DevParaCfg(RF69_DEV_FREQ916N868, RF69_FREQ_916);
	Rf69_DevParaCfg(RF69_DEV_FREQ433, RF69_FREQ_433);
}

int Subg_GetRssi(void) 
{
	KIT_LOG(TAG, "Rssi = %d.", rxPktRssi);
	return rxPktRssi;
}

uint16_t Subg_GetRxPktCnt(void) 
{
	return rxPktCnt;
}

uint16_t Subg_GetTxPktCnt(void) 
{
	return txPktCnt;
}

void Subg_SetPreamble(uint16_t preamble) 
{
	preambleWord = preamble;
}

void Subg_SetPktLen(uint8_t len) 
{
	pktLen = len;
}

void Subg_SetIntFlg(void)
{
	cmdIntFlag = true;
}

void Subg_ClrIntFlg(void)
{
	cmdIntFlag = false;
}

/*void Subg_Test(void)
{
	uint8_t data[] = {0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55};
	uint8_t i;
	
	subgMode = SUBG_MODE_OMNIPOD;	
	for(i = 0; i < 100; i++)
	{
		Subg_SendPkt(data, 12, 250, 1000, 300);	
	}
}*/



