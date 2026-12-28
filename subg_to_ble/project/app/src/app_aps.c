/**
 *@file app_aps.c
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
#include "app_timer.h"
#include "kit_fifo.h"
#include "kit_log.h"
#include "app_ble.h"
#include "kit_delay.h"
#include "kit_utils.h"
#include "app_subg.h"
#include "ocp.h"
#include "4b6b.h"
#include "manchester.h"

#define RILEY_LINK_FXOSC	(24000000)

#define MAX_868_FREQ		(870000000)
#define MIN_868_FREQ		(866000000)
#define MAX_916_FREQ		(918000000)
#define MIN_916_FREQ		(914000000)
#define MAX_433_FREQ		(435000000)
#define MIN_433_FREQ		(431000000)

#define SUBG_STATE_OK 		"OK"
#define SUBG_SW_VER  		"subg_rfspy 2.2"

#define APS_MAX_PARA_LEN				16
#define SUBG_MAX_PKT_LEN				241// fits 0xDD + rssi + pktCnt + payload <= 244

#define APS_CMD_QUEUE_SIZE				7// 7 = 6 usable (1.5x sw3.3's 4 usable)

#define BLE_RESPONSE_MAX_LEN			244

#define RESPONSE_CODE_RX_TIMEOUT 		0xaa
#define RESPONSE_CODE_CMD_INTERRUPTED 	0xbb
#define RESPONSE_CODE_SUCCESS 			0xdd
#define RESPONSE_CODE_PARAM_ERROR 		0x11
#define RESPONSE_CODE_UNKNOWN_COMMAND 	0x22
/* Standard subg_rfspy zero-data error code: used when radio TX did not complete
 * (MODEREADY/FIFO/PacketSent timeout). Both iOS RileyLinkBLEKit (.zeroData -> invalidResponse)
 * and AAPS (RFSpyRLResponse.ZeroData) reject it immediately without hanging for timeout or
 * triggering Omnipod ackUntilQuiet false-ACK (which 0xAA would cause). */
#define RESPONSE_CODE_ZERO_DATA 		0xcc

#define TAG		"APS"

typedef enum
{
	CMD_GET_STATE       = 0x01,
	CMD_GET_VER         = 0x02,
	CMD_GET_PKT         = 0x03,
	CMD_SEND_PKT        = 0x04,
	CMD_SEND_AND_LISTEN = 0x05,
	CMD_UPDATE_REG      = 0x06,
	CMD_RESET           = 0x07,
	CMD_LED             = 0x08,
	CMD_READ_REG        = 0x09,
	CMD_SET_MODE_REG    = 0x0a,
	CMD_SET_SW_ENCODING = 0x0b,
	CMD_SET_PREAMBLE    = 0x0c,
	CMD_RESET_RADIO_CFG = 0x0d,
	CMD_GET_STATISTICS  = 0x0e
}eCmdTypes_t;

typedef enum 
{
	ENCRYPT_NONE = 0,
	ENCRYPT_MANCHESTER = 1,
	ENCRYPT_4B6B = 2,
}eEncryptType_t;

typedef struct 
{
	eCmdTypes_t	cmd;
	int8_t 		rssi;
	uint16_t 	pktLen;
	uint8_t 	pkt[256];//two types data:raw data or encoded data
}stApsReqPkt_t;

typedef struct __attribute__((packed)) 
{
	uint8_t rssi;
	uint8_t pktCnt;
	uint8_t pkt[SUBG_MAX_PKT_LEN];
}stSubgRespPkt_t;

typedef struct __attribute__((packed)) 
{
	uint8_t  listenChan;
	uint32_t listenTimeout;
}stCmdGetPkt_t;

typedef struct __attribute__((packed)) 
{
	uint8_t  sendChan;
	uint8_t  repeatCnt;
	uint16_t repeatIntvl;
	uint16_t preambleExtend;
	uint8_t  sendPkt[];
}stCmdSendPkt_t;

typedef struct __attribute__((packed)) 
{
	uint8_t  sendChan;
	uint8_t  repeatCnt;
	uint16_t repeatIntvl;
	uint8_t  listenChan;
	uint32_t listenTimeout;
	uint8_t  retryCnt;
	uint16_t preambleExtend;
	uint8_t  sendPkt[];
}stCmdSendAndListen_t;

typedef struct __attribute__((packed)) 
{
	uint32_t  updTime;
	uint16_t  rxOverflowCnt;
	uint16_t  rxFifoOverflowCnt;
	uint16_t  pktRxCnt;
	uint16_t  pktTxCnt;
	uint16_t  crcFailCnt;
	uint16_t  spiSyncFailCnt;
	uint16_t  placeholder0;
	uint16_t  placeholder1;
}stCmdGetStatisticsRespPkt_t;

static stKitFifoStruct_t apsCmdQueue;
static stApsReqPkt_t apsCmdBuf[APS_CMD_QUEUE_SIZE];
/* Thread-mode-only scratch buffers (used exclusively inside Aps_Process(); never from ISR). */
static stApsReqPkt_t s_aps_proc_req;
/* SoftDevice BLE event context only (SWI2, non-reentrant); keeps 260 B off ISR stack. */
static stApsReqPkt_t s_aps_put_req;
static uint8_t s_aps_encode_pkt[256];
/* CC111x FREQ2/FREQ1/FREQ0 mirror; Aps_Init() derives it from the boot radio mode. */
static uint8_t subgFreqReg[3];
static bool freqDirty = false;
static uint8_t usePktLen = 0;
static eEncryptType_t encryptType = ENCRYPT_NONE;
/* Toggled from SoftDevice event context (connect/disconnect), read by thread-mode Aps_Process. */
static volatile bool apsLoopStart = false;

static bool encrypt_set(eEncryptType_t type) 
{
	switch(type) 
	{
		case ENCRYPT_NONE:
		case ENCRYPT_MANCHESTER:
		case ENCRYPT_4B6B:
			encryptType = type;
			//KIT_LOG(TAG, "Encrypt set: 0x%02X.", encryptType);
			break;
			
		default:
			return false;
	}
	return true;
}

static uint16_t encrypt_encode(uint8_t *pSrc, uint8_t *pDst, uint16_t len) 
{
	uint16_t encodeLen = 0;
	
	switch(encryptType) 
	{
		case ENCRYPT_NONE:
			//KIT_LOG(TAG, "Encode type: NONE.");
			memcpy(pDst, pSrc, len);
			encodeLen = len;
			break;
			
		case ENCRYPT_MANCHESTER:
			//KIT_LOG(TAG, "Encode type: MANCHESTER.");
			if(encode_manchester(pSrc, pDst, len))
			{
				encodeLen = len * 2;
			}
			break;

		case ENCRYPT_4B6B:
			//KIT_LOG(TAG, "Encode type: 4B6B.");
			encodeLen = encode_4b6b(pSrc, pDst, len);			
			break;
			
		default:
			//KIT_LOG(TAG, "Encode: unknown encode type 0x%02X.", encryptType);
			break;
	}
	
	//KIT_LOG(TAG, "Encode len: %d.", encodeLen);
	
	return encodeLen;
}


uint16_t encrypt_decode(uint8_t *pSrc, uint8_t *pDst, uint16_t len) 
{
	uint16_t decodeLen = 0;

	switch(encryptType) 
	{
		case ENCRYPT_NONE:
			//KIT_LOG(TAG, "Decode type: NONE.");
			memcpy(pDst, pSrc, len);
			decodeLen = len;
			break;
		
		case ENCRYPT_MANCHESTER:
			//KIT_LOG(TAG, "Decode type: MANCHESTER.");			
			decodeLen = decode_manchester(pSrc, pDst, len);
			break;

		case ENCRYPT_4B6B:
			//KIT_LOG(TAG, "Decode type: 4B6B.");
			decodeLen = decode_4b6b(pSrc, pDst, len);
			break;
			
		default:
			//KIT_LOG(TAG, "Decode: unknown decode type 0x%02X.", encryptType);
			break;
	}
	
	//KIT_LOG(TAG, "Decode len: %d.", decodeLen);
	
	return decodeLen;
}

static void send_byte_to_ble(const uint8_t byte) 
{
	uint8_t sendByte;

	sendByte = byte;
	Ble_IpsNotifyRespCntAndSendData(&sendByte, 1);
}

static void send_bytes_to_ble(const uint8_t *pBytes, int len) 
{
	/* Reuse thread-mode-only s_aps_encode_pkt (256 B >= BLE_RESPONSE_MAX_LEN = 244 B).
	 * At every call site TX encoding is complete and pBytes never aliases s_aps_encode_pkt. */
	uint8_t *sendBytes = s_aps_encode_pkt;
	uint16_t sendLen = 0;

	if (len < 0 || (len + 1) > BLE_RESPONSE_MAX_LEN)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}
		
	sendBytes[0] = RESPONSE_CODE_SUCCESS;
	if (len > 0)
	{
		memcpy(sendBytes + 1, pBytes, (size_t)len);
	}
	sendLen = (uint16_t)(len + 1);
	Ble_IpsNotifyRespCntAndSendData(sendBytes, sendLen);
}

static uint8_t  convert_rssi_to_cc111x(int rssi) 
{
	uint8_t cc111xRssi;
	int offset = 73;
	
	cc111xRssi = (uint8_t)((rssi + offset) * 2);
	
	return cc111xRssi;
}

static bool valid_freq_and_set_mode(uint32_t freq) 
{
	if (MIN_868_FREQ <= freq && freq <= MAX_868_FREQ) 
	{
		Subg_SetMode(SUBG_MODE_MINIMED_WWL);
		//KIT_LOG(TAG, "Set subg mode 868.");
		return true;
	}
	else if (MIN_916_FREQ <= freq && freq <= MAX_916_FREQ) 
	{
		Subg_SetMode(SUBG_MODE_MINIMED_NAS);
		//KIT_LOG(TAG, "Set subg mode 916.");
		return true;
	}
	else if (MIN_433_FREQ <= freq && freq <= MAX_433_FREQ) 
	{
		Subg_SetMode(SUBG_MODE_OMNIPOD);
		//KIT_LOG(TAG, "Set subg mode 433.");
		return true;
	}
	return false;
}

static uint32_t freq_reg_to_hz(void)
{
	uint32_t regValue = ((uint32_t)subgFreqReg[0] << 16) + ((uint32_t)subgFreqReg[1] << 8) + ((uint32_t)subgFreqReg[2]);
	return (uint32_t)(((uint64_t)regValue * RILEY_LINK_FXOSC) >> 16);
}

static bool check_and_set_freq(void)
{
	uint32_t freq = freq_reg_to_hz();
	eSubgMode_t oldMode = Subg_GetMode();
	
	if(valid_freq_and_set_mode(freq)) 
	{
		freqDirty = false;
		if (Subg_GetMode() != oldMode)
		{
			Subg_CfgRf();
		}
		KIT_LOG(TAG, "Set freq to: %dHz.", freq);
		Subg_SetFreq(freq);
		return true;
	} 
	else 
	{
		KIT_LOG(TAG, "Invalid freq: %dHz.", freq);
		return false;
	}
}

static void ensure_freq_applied(void)
{
	if (freqDirty)
	{
		check_and_set_freq();
	}
}

static bool validate_raw_tx_len(uint16_t sendPktLen)
{
	bool isOmnipod = (Subg_GetMode() == SUBG_MODE_OMNIPOD);

	switch (encryptType)
	{
		case ENCRYPT_MANCHESTER:
			return isOmnipod ? (sendPktLen <= 126U) : (sendPktLen <= 127U);

		case ENCRYPT_4B6B:
			return isOmnipod ? (sendPktLen <= 168U) : (sendPktLen <= 169U);

		case ENCRYPT_NONE:
			return isOmnipod ? (sendPktLen <= 252U) : (sendPktLen <= 254U);

		default:
			return false;
	}
}

static uint16_t read_be16(const uint8_t *p)
{
	return (uint16_t)(((uint16_t)p[0] << 8) | p[1]);
}

static uint32_t read_be32(const uint8_t *p)
{
	return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) | ((uint32_t)p[2] << 8) | p[3];
}

static void cmd_set_sw_encoding(const uint8_t *buf, uint16_t len) 
{
	if (len < 1)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}
	if(encrypt_set((eEncryptType_t)buf[0]))
	{
		send_byte_to_ble(RESPONSE_CODE_SUCCESS);
	}
	else
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
	}
}

static void cmd_set_mode_reg(void) 
{
	send_byte_to_ble(RESPONSE_CODE_SUCCESS);
}

static void sync_freq_reg_to_mode_default(eSubgMode_t mode)
{
	switch (mode)
	{
		case SUBG_MODE_OMNIPOD:
			subgFreqReg[0] = 0x12;
			subgFreqReg[1] = 0x14;
			subgFreqReg[2] = 0x83;
			break;

		case SUBG_MODE_MINIMED_WWL:
			subgFreqReg[0] = 0x24;
			subgFreqReg[1] = 0x2E;
			subgFreqReg[2] = 0x66;
			break;

		case SUBG_MODE_MINIMED_NAS:
		default:
			subgFreqReg[0] = 0x26;
			subgFreqReg[1] = 0x30;
			subgFreqReg[2] = 0x83;
			break;
	}
	freqDirty = false;
}

static eSubgRxStatus_t listen_and_decode(uint32_t listenTimeout, uint8_t *decodePkt, uint16_t *pDecodeLen)
{
	/* Reuse thread-mode-only s_aps_proc_req.pkt (256 B >= SUBG_MAX_PKT_LEN = 241 B);
	 * both callers finish reading command parameters before calling listen_and_decode(). */
	uint8_t *getPkt = s_aps_proc_req.pkt;
	uint8_t getPktLen = 0;
	uint64_t tStart = Timer_GetCnt();
	uint64_t lastWdtMs = tStart;
	uint32_t effectiveTimeout = (listenTimeout > 0) ? listenTimeout : 60000U;
	uint64_t wdtFeedCeilMs = (uint64_t)effectiveTimeout + WDT_LOOP_FEED_MAX_MS;
	eSubgRxStatus_t result;

	*pDecodeLen = 0;

	while (1)
	{
		uint64_t now = Timer_GetCnt();
		uint64_t elapsed = now - tStart;
		if (elapsed >= effectiveTimeout)
		{
			return SUBG_RX_TIMEOUT;
		}
		if ((now - lastWdtMs) >= 1000ULL && elapsed < wdtFeedCeilMs)
		{
			Wdt_FeedMain();
			lastWdtMs = now;
		}
		uint32_t remaining = (uint32_t)(effectiveTimeout - elapsed);
		uint32_t slice = (remaining > 12000U) ? 12000U : remaining;
		getPktLen = 0;
		result = Subg_GetPkt(getPkt, (uint8_t)SUBG_MAX_PKT_LEN, &getPktLen, slice, usePktLen);
		now = Timer_GetCnt();
		elapsed = now - tStart;
		if ((now - lastWdtMs) >= 1000ULL && elapsed < wdtFeedCeilMs)
		{
			Wdt_FeedMain();
			lastWdtMs = now;
		}
		if (result == SUBG_RX_TIMEOUT && remaining > 12000U)
		{
			continue;
		}
		if (result != SUBG_RX_OK)
		{
			return result;
		}
		if (getPktLen == 0)
		{
			continue;
		}
		Kit_PrintBytes(TAG, "Rx done:", (const uint8_t*)getPkt, getPktLen);
		*pDecodeLen = encrypt_decode(getPkt, decodePkt, getPktLen);
		if (*pDecodeLen == 0)
		{
			continue;
		}
		if (*pDecodeLen > (uint16_t)(BLE_RESPONSE_MAX_LEN - 3))
		{
			*pDecodeLen = (uint16_t)(BLE_RESPONSE_MAX_LEN - 3);
		}
		return SUBG_RX_OK;
	}
}

static void cmd_get_pkt(const uint8_t *pBuf, uint16_t len) 
{
	eSubgRxStatus_t result;
	stSubgRespPkt_t subgResp;	/* decoded payload is written straight into subgResp.pkt */
	uint16_t decodePktLen = 0;
	uint32_t listenTimeout;

	if (len < 5)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	ensure_freq_applied();
	listenTimeout = read_be32(pBuf + 1);
	KIT_LOG(TAG, "Listen timeout: %d.", listenTimeout);
	
	result = listen_and_decode(listenTimeout, subgResp.pkt, &decodePktLen);
	
	switch(result)
	{
		case SUBG_RX_OK:		
			subgResp.rssi = convert_rssi_to_cc111x(Subg_GetRssi());
			subgResp.pktCnt = (uint8_t)(Subg_GetRxPktCnt() & 0xff);
			send_bytes_to_ble((const uint8_t *)&subgResp, 2 + (int)decodePktLen);
			break;
			
		case SUBG_RX_TIMEOUT:
			KIT_LOG(TAG, "Resp: rx timeout!");
			send_byte_to_ble(RESPONSE_CODE_RX_TIMEOUT);
			break;

		case SUBG_RX_INT:
			KIT_LOG(TAG, "Resp: rx interrupted!");
			send_byte_to_ble(RESPONSE_CODE_CMD_INTERRUPTED);
			break;
			
		default:
			break;
	}
}

static void cmd_get_state(void) 
{
	send_bytes_to_ble((const uint8_t *)SUBG_STATE_OK, strlen(SUBG_STATE_OK));
}

static void cmd_get_version(void) 
{
	send_bytes_to_ble((const uint8_t *)SUBG_SW_VER, strlen(SUBG_SW_VER));
}

static uint8_t tx_status_to_response(eSubgTxStatus_t status)
{
	switch (status)
	{
		case SUBG_TX_OK:			return RESPONSE_CODE_SUCCESS;
		case SUBG_TX_INT:			return RESPONSE_CODE_CMD_INTERRUPTED;
		case SUBG_TX_OVER_BUDGET:	return RESPONSE_CODE_PARAM_ERROR;
		case SUBG_TX_HW_ERROR:
		default:					return RESPONSE_CODE_ZERO_DATA;
	}
}
 
static void cmd_send_pkt(const uint8_t *pBuf, uint16_t len) 
{
	uint16_t sendPktLen = 0;
	uint16_t encodePktLen = 0;
	uint8_t repeatCnt;
	uint16_t repeatIntvl;
	uint16_t preambleExtend;
	const uint8_t *pPayload;

	if (len < 6)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	repeatCnt = pBuf[1];
	repeatIntvl = read_be16(pBuf + 2);
	preambleExtend = read_be16(pBuf + 4);
	pPayload = pBuf + 6;
	sendPktLen = (uint16_t)(len - 6U);
	
	KIT_LOG(TAG, "Len: %d, repeat cnt: %d, repeat intvl: %d, preamble extend: %d.", 
		len, repeatCnt, repeatIntvl, preambleExtend);
	
	ensure_freq_applied();

	if (encryptType == ENCRYPT_NONE && (sendPktLen > 0 && pPayload[sendPktLen - 1] == 0) && (Subg_GetMode() != SUBG_MODE_OMNIPOD))
	{
		sendPktLen--;
		KIT_LOG(TAG, "Last byte is 0, len - 1.");
	}

	if (!validate_raw_tx_len(sendPktLen))
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	memset(s_aps_encode_pkt, 0, sizeof(s_aps_encode_pkt));
	encodePktLen = encrypt_encode((uint8_t *)pPayload, s_aps_encode_pkt, sendPktLen);
	if ((Subg_GetMode() == SUBG_MODE_OMNIPOD && (encodePktLen + 3U) > 255U) ||
		(Subg_GetMode() != SUBG_MODE_OMNIPOD && (encodePktLen + 1U) > 255U) ||
		!Subg_TxWithinBudget(repeatCnt, repeatIntvl, preambleExtend))
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	send_byte_to_ble(tx_status_to_response(Subg_SendPkt(s_aps_encode_pkt, encodePktLen, repeatCnt, repeatIntvl, preambleExtend)));
}
	
static void cmd_send_and_listen(const uint8_t *pBuf, uint16_t len) 
{
	uint16_t sendPktLen = 0;
	uint16_t encodePktLen = 0;
	eSubgRxStatus_t result;
	stSubgRespPkt_t subgResp;	/* decoded payload is written straight into subgResp.pkt */
	uint16_t decodePktLen = 0;
	uint8_t repeatCnt;
	uint16_t repeatIntvl;
	uint32_t listenTimeout;
	uint8_t retryCnt;
	uint16_t preambleExtend;
	const uint8_t *pPayload;
	eSubgTxStatus_t txStatus;

	if (len < 12)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	repeatCnt = pBuf[1];
	repeatIntvl = read_be16(pBuf + 2);
	listenTimeout = read_be32(pBuf + 5);
	retryCnt = pBuf[9];
	preambleExtend = read_be16(pBuf + 10);
	pPayload = pBuf + 12;
	sendPktLen = (uint16_t)(len - 12U);
	
	KIT_LOG(TAG, "Len: %d, repeat cnt: %d, repeat intvl: %d.", len, repeatCnt, repeatIntvl);
	KIT_LOG(TAG, "Listen timeout: %d, retry cnt: %d, preamble extend: %d.", listenTimeout, retryCnt, preambleExtend);

	ensure_freq_applied();

	if (encryptType == ENCRYPT_NONE && (sendPktLen > 0 && pPayload[sendPktLen - 1] == 0) && (Subg_GetMode() != SUBG_MODE_OMNIPOD))
	{
		sendPktLen--;
		KIT_LOG(TAG, "Last byte is 0, len - 1.");
	}

	if (!validate_raw_tx_len(sendPktLen))
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	memset(s_aps_encode_pkt, 0, sizeof(s_aps_encode_pkt));
	encodePktLen = encrypt_encode((uint8_t *)pPayload, s_aps_encode_pkt, sendPktLen);
	if ((Subg_GetMode() == SUBG_MODE_OMNIPOD && (encodePktLen + 3U) > 255U) ||
		(Subg_GetMode() != SUBG_MODE_OMNIPOD && (encodePktLen + 1U) > 255U) ||
		!Subg_TxWithinBudget(repeatCnt, repeatIntvl, preambleExtend))
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}
	
	Kit_PrintBytes(TAG, "Send to subg:", (const uint8_t*)s_aps_encode_pkt, encodePktLen);

	uint64_t cmdStartMs = Timer_GetCnt();
	uint64_t lastWdtMs = cmdStartMs;
	uint64_t effectiveListenMs = (listenTimeout > 0) ? (uint64_t)listenTimeout : 60000ULL;
	uint64_t cmdWdtCeilMs = ((uint64_t)retryCnt + 1ULL) * effectiveListenMs + WDT_LOOP_FEED_MAX_MS;
	if (cmdWdtCeilMs > 120000ULL)
	{
		cmdWdtCeilMs = 120000ULL;
	}

	txStatus = Subg_SendPktKeepAwake(s_aps_encode_pkt, encodePktLen, repeatCnt, repeatIntvl, preambleExtend);
	result = (txStatus == SUBG_TX_OK) ? listen_and_decode(listenTimeout, subgResp.pkt, &decodePktLen) : SUBG_RX_INT;

	while(txStatus == SUBG_TX_OK && result == SUBG_RX_TIMEOUT && retryCnt > 0)
	{
		uint64_t now = Timer_GetCnt();
		if ((now - lastWdtMs) >= 1000ULL && (now - cmdStartMs) < cmdWdtCeilMs)
		{
			Wdt_FeedMain();
			lastWdtMs = now;
		}
		KIT_LOG(TAG, "Retry send and listen!", result);
		txStatus = Subg_SendPktKeepAwake(s_aps_encode_pkt, encodePktLen, 0, repeatIntvl, preambleExtend);
		result = (txStatus == SUBG_TX_OK) ? listen_and_decode(listenTimeout, subgResp.pkt, &decodePktLen) : SUBG_RX_INT;
		retryCnt--;
	}	

	Subg_Sleep();

	if (txStatus != SUBG_TX_OK)
	{
		send_byte_to_ble(tx_status_to_response(txStatus));
		return;
	}

	switch(result)
	{
		case SUBG_RX_OK:		
			subgResp.rssi = convert_rssi_to_cc111x(Subg_GetRssi());
			subgResp.pktCnt = (uint8_t)(Subg_GetRxPktCnt() & 0xff);
			send_bytes_to_ble((const uint8_t *)&subgResp, 2 + (int)decodePktLen);
			break;
			
		case SUBG_RX_TIMEOUT:
			KIT_LOG(TAG, "Resp: rx timeout!");
			send_byte_to_ble(RESPONSE_CODE_RX_TIMEOUT);
			break;

		case SUBG_RX_INT:
			KIT_LOG(TAG, "Resp: rx interrupted!");
			send_byte_to_ble(RESPONSE_CODE_CMD_INTERRUPTED);
			break;
			
		default:
			break;
	}
}
 
static void cmd_update_reg(const uint8_t *pBuf, uint16_t len) 
{
	uint8_t addr;
	uint8_t value;
	
	// AAPS sends 2 bytes, Loop sends 10
	if (len < 2) 
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	addr = pBuf[0];
	value = pBuf[1];
	
	switch(addr) 
	{			
		case 0x02:
			KIT_LOG(TAG, "Upd reg: set pkt_len: 0x%02x", value);
			usePktLen = (value > 0) ? 1 : 0;
			Subg_SetPktLen(value);
			break;

		case 0x09:
		case 0x0A:
			KIT_LOG(TAG, "Upd reg: addr 0x%02X, value 0x%02X.", addr, value);
			subgFreqReg[addr - 0x09] = value;
			freqDirty = true;
			break;

		case 0x0B:
			KIT_LOG(TAG, "Upd reg: addr 0x%02X, value 0x%02X.", addr, value);
			subgFreqReg[addr - 0x09] = value;
			check_and_set_freq();
			break;
			
		case 0x0C:
		{
			eSubgMode_t targetMode;
			uint32_t minHz;
			uint32_t maxHz;
			bool matched = true;

			switch (value)
			{
				case 0x59:
					targetMode = SUBG_MODE_MINIMED_WWL;
					minHz = MIN_868_FREQ;
					maxHz = MAX_868_FREQ;
					break;
				case 0x99:
					targetMode = SUBG_MODE_MINIMED_NAS;
					minHz = MIN_916_FREQ;
					maxHz = MAX_916_FREQ;
					break;
				case 0xCA:
					targetMode = SUBG_MODE_OMNIPOD;
					minHz = MIN_433_FREQ;
					maxHz = MAX_433_FREQ;
					break;
				default:
					matched = false;
					break;
			}
			if (matched)
			{
				/* AAPS writes FREQ0/FREQ1/FREQ2 before MDMCFG4, so FREQ1/FREQ2 may still be
				 * pending (freqDirty). Preserve a valid in-band frequency the host already sent;
				 * otherwise sync to the target mode's default frequency. */
				uint32_t pendingHz = freq_reg_to_hz();
				bool inBand = (minHz <= pendingHz && pendingHz <= maxHz);

				if (Subg_GetMode() != targetMode)
				{
					Subg_SetMode(targetMode);
					Subg_CfgRf();
					if (inBand)
					{
						Subg_SetFreq(pendingHz);
						freqDirty = false;
					}
					else
					{
						sync_freq_reg_to_mode_default(targetMode);
					}
				}
				else if (freqDirty && inBand)
				{
					Subg_SetFreq(pendingHz);
					freqDirty = false;
				}
			}
			break;
		}
			
		default:
			KIT_LOG(TAG, "Upd reg: addr 0x%02X, ignored!", addr);
			break;
	}
	send_byte_to_ble(RESPONSE_CODE_SUCCESS);
}

static void cmd_led_mode(void) 
{
	send_byte_to_ble(RESPONSE_CODE_SUCCESS);
}

static void cmd_read_reg(const uint8_t *pBuf, uint16_t len) 
{
	uint8_t addr;
	uint8_t value = 0;
	
	if (len < 1) 
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}

	addr = pBuf[0];

	switch(addr) 
	{		  
		case 0x09:
		case 0x0A:
		case 0x0B:
			value = subgFreqReg[addr - 0x09];
		  break;
		  		  
		default:
		  value = 0x5A;
	}
	send_bytes_to_ble((const uint8_t *)(&value), 1);
}


void cmd_set_preamble(const uint8_t *pBuf, uint16_t len) 
{
	if (len < 2)
	{
		send_byte_to_ble(RESPONSE_CODE_PARAM_ERROR);
		return;
	}
	Subg_SetPreamble((uint16_t)(((uint16_t)pBuf[0] << 8) | pBuf[1]));
	send_byte_to_ble(RESPONSE_CODE_SUCCESS);
}

static void cmd_reset_radio_config(void) 
{
	Subg_CfgRf();
	encrypt_set(ENCRYPT_NONE);
	Subg_SetPreamble(0);
	usePktLen = 0;
	Subg_SetPktLen(0);
	sync_freq_reg_to_mode_default(Subg_GetMode());
	send_byte_to_ble(RESPONSE_CODE_SUCCESS);
}

static void cmd_reset(void)
{
	cmd_reset_radio_config();
}

static void cmd_get_statistics(void)
{
	stCmdGetStatisticsRespPkt_t statistics;

	statistics.updTime = (uint32_t)Timer_GetCnt();	/* uptime in ms (wraps after ~49.7 days) */
	Kit_ReverseFourBytes((uint32_t *)&statistics.updTime);
	statistics.rxOverflowCnt = 0;
	statistics.rxFifoOverflowCnt = 0;
	statistics.pktRxCnt = Subg_GetRxPktCnt();
	Kit_ReverseTwoBytes((uint16_t *)&statistics.pktRxCnt);
	statistics.pktTxCnt = Subg_GetTxPktCnt();
	Kit_ReverseTwoBytes((uint16_t *)&statistics.pktTxCnt);
	statistics.crcFailCnt = 0;
	statistics.spiSyncFailCnt = 0;
	statistics.placeholder0 = 0; // Placeholder
	statistics.placeholder1 = 0; // Placeholder
	send_bytes_to_ble((const uint8_t *)(&statistics), sizeof(statistics));
}

bool Aps_Process(void)
{
	if(!apsLoopStart)
	{
		return false;
	}

	if(!Kit_FifoStructOut(&apsCmdQueue, (void *)&s_aps_proc_req, 1)) 
	{
		return false;
	}

	Subg_ClrIntFlg();
	switch (s_aps_proc_req.cmd) 
	{
		case CMD_GET_STATE:
			KIT_LOG(TAG, "CMD_GET_STATE.");
			cmd_get_state();
			break;
			
		case CMD_GET_VER:
			KIT_LOG(TAG, "CMD_GET_VER.");
			cmd_get_version();
			break;
			
		case CMD_GET_PKT:
			//KIT_LOG(TAG, "CMD_GET_PKT.");
			cmd_get_pkt(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_SEND_PKT:
			//KIT_LOG(TAG, "CMD_SEND_PKT.");
			cmd_send_pkt(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_SEND_AND_LISTEN:
			KIT_LOG(TAG, "CMD_SEND_AND_LISTEN.");
			cmd_send_and_listen(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_UPDATE_REG:
			//KIT_LOG(TAG, "CMD_UPDATE_REG.");
			cmd_update_reg(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;

		case CMD_RESET:
			KIT_LOG(TAG, "CMD_RESET.");
			cmd_reset();
			break;
			
		case CMD_LED:
			//KIT_LOG(TAG, "CMD_LED.");
			cmd_led_mode();
			break;
			
		case CMD_READ_REG:
			KIT_LOG(TAG, "CMD_READ_REG.");
			cmd_read_reg(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_SET_MODE_REG:
			KIT_LOG(TAG, "CMD_SET_MODE_REG.");
			cmd_set_mode_reg();
			break;
			
		case CMD_SET_SW_ENCODING:
			KIT_LOG(TAG, "CMD_SET_SW_ENCODING.");
			cmd_set_sw_encoding(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_SET_PREAMBLE:
			KIT_LOG(TAG, "CMD_SET_PREAMBLE.");
			cmd_set_preamble(s_aps_proc_req.pkt, s_aps_proc_req.pktLen);
			break;
			
		case CMD_RESET_RADIO_CFG:
			KIT_LOG(TAG, "CMD_RESET_RADIO_CFG.");
			cmd_reset_radio_config();
			break;
			
		case CMD_GET_STATISTICS:
			KIT_LOG(TAG, "CMD_GET_STATISTICS.");
			cmd_get_statistics();
			break;

		default:
			KIT_LOG(TAG, "Unkown cmd 0x%02x.", s_aps_proc_req.cmd);
			send_byte_to_ble(RESPONSE_CODE_UNKNOWN_COMMAND);
			break;
	}
	return true;
}

void Aps_PutCmd(const uint8_t *pBuf, uint16_t len, int8_t rssi) 
{
	if (pBuf == NULL || len < 2) 
	{
		//KIT_LOG(TAG, "Put cmd: len = %d, return!", len);
		return;
	}
	
	if (pBuf[0] != len - 1 || (uint16_t)(len - 2U) > sizeof(((stApsReqPkt_t *)0)->pkt)) 
	{
		//KIT_LOG(TAG, "Put cmd: len = %d, byte0 = 0x%02X, return!", len, pBuf[0]);
		return;
	}
	
	eCmdTypes_t cmd = (eCmdTypes_t)pBuf[1];
	
	s_aps_put_req.cmd = cmd;
	s_aps_put_req.pktLen = (uint16_t)(len - 2U);
	s_aps_put_req.rssi = rssi;
	memcpy(s_aps_put_req.pkt, pBuf + 2, s_aps_put_req.pktLen);
	
	if(!Kit_FifoStructIn(&apsCmdQueue, (void*)&s_aps_put_req, 1)) 
	{
		KIT_LOG(TAG, "Cannot queue cmd 0x%02x.", cmd);
		return;
	}
	
	/* The SoftDevice event that delivered this command also wakes the main loop
	 * (sd_app_evt_wait returns on any pending application interrupt). */
	Subg_SetIntFlg();	
}

void Aps_ClearQueue(void)
{
	Kit_FifoStructClear(&apsCmdQueue);
}

void Aps_Init(void)
{
	Kit_FifoStructCreate(&apsCmdQueue, (void*)apsCmdBuf, sizeof(apsCmdBuf), sizeof(stApsReqPkt_t));
	sync_freq_reg_to_mode_default(Subg_GetMode());
	KIT_LOG(TAG, "Init OK!");
}

void Aps_StartLoop(void)
{
	if(!apsLoopStart)
	{
		apsLoopStart = true;
		KIT_LOG(TAG, "Loop start!");
	}
}

void Aps_StopLoop(void)
{
	Subg_SetIntFlg();
	Aps_ClearQueue();
	if(apsLoopStart)
	{
		apsLoopStart = false;
		KIT_LOG(TAG, "Loop stop!");
	}
}


