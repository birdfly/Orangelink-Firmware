/**
 *@file app_subg.h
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
#ifndef __APP_SUBG_H__
#define __APP_SUBG_H__
#include <stdint.h>
#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum
{
	SUBG_MODE_OMNIPOD = 0,
	SUBG_MODE_MINIMED_NAS,
	SUBG_MODE_MINIMED_WWL
}eSubgMode_t;

typedef enum
{
	SUBG_RX_OK = 0,
	SUBG_RX_TIMEOUT,
	SUBG_RX_INT
}eSubgRxStatus_t;

typedef enum
{
	SUBG_TX_OK = 0,
	SUBG_TX_INT,			/* cmdIntFlag set or BLE disconnected: packet(s) not (fully) sent */
	SUBG_TX_HW_ERROR,		/* MODEREADY / FIFO / PacketSent timeout: radio did not complete */
	SUBG_TX_OVER_BUDGET		/* SUBG_TX_MAX_DURATION_MS reached before all repeats were sent */
}eSubgTxStatus_t;

typedef struct
{
	eSubgMode_t mode;
	uint32_t	freqHz;		/* 0 = register-table default of the mode */
}stSubgRfState_t;

#define SUBG_MAX_RX_LEN				107U
#define WDT_LOOP_FEED_MAX_MS		15000ULL
/* Single per-command TX ceiling (repeats + intervals + preamble extension + airtime).
 * Commands whose requested waits alone reach it are rejected up front (0x11); the TX loop
 * feeds the WDT while below it and aborts with SUBG_TX_OVER_BUDGET when it is reached. */
#define SUBG_TX_MAX_DURATION_MS		30000ULL

void Subg_SetMode(eSubgMode_t mode);
eSubgMode_t Subg_GetMode(void);
bool Subg_TxWithinBudget(uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt);
eSubgTxStatus_t Subg_SendPkt(uint8_t *pBuf, uint16_t len, uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt);
eSubgTxStatus_t Subg_SendPktKeepAwake(uint8_t *pBuf, uint16_t len, uint8_t repeatCnt, uint16_t repeatIntvl, uint16_t preambleExt);
void Subg_SaveRfState(stSubgRfState_t *pState);
void Subg_RestoreRfState(const stSubgRfState_t *pState);
eSubgRxStatus_t Subg_GetPkt(uint8_t *pRxBuf, uint8_t maxLen, uint8_t *pRxLen, uint32_t timeout, uint8_t usePktLen); 
void Subg_SetFreq(uint32_t freqHz);
void Subg_CfgRf(void);
void Subg_Init(void);
void Subg_Sleep(void);
int Subg_GetRssi(void); 
uint16_t Subg_GetRxPktCnt(void); 
uint16_t Subg_GetTxPktCnt(void); 
void Subg_SetPreamble(uint16_t preamble); 
void Subg_SetPktLen(uint8_t len); 
void Subg_SetIntFlg(void);
void Subg_ClrIntFlg(void);
//void Subg_Test(void);

#ifdef __cplusplus
}
#endif

#endif


