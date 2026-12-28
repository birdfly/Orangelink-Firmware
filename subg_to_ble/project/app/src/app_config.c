#include "app_timer.h"
#include "ble_ips.h"
#include "kit_fifo.h"
#include "kit_log.h"
#include "led.h"
#include "motor.h"
#if defined(BOARD_XH_5102)	
#include "buzzer.h"
#endif
#include "boards.h"
#include "ocp.h"
#include "app_ble.h"
#include "app_battery.h"
#include "app_config.h"

#define TAG "CFG"

#define CFG_STORE_ADDR			FLASH_PAGE_0_ADDR
#define CFG_INIT_FLG			0xAA55AA55
#define CFG_MOTION_DATA_SIZE	16 

#define CFG_REQ_PARA_MAX_LEN	2
#define CFG_REQ_QUEUE_SIZE		5// 5 = 4 usable

#define CFG_RESP_SUCCESS 		0xaa
#define CFG_RESP_SENSOR_FAIL 	0xbb
#define CFG_RESP_PARAM_ERROR 	0xcc
#define CFG_RESP_UNKNOWN_CMD 	0xdd

#define CFG_RESP_HEADER_TYPE_ERR_LEN   	3

#define CFG_UPDATE_TIMEOUT     	20
#define CFG_STATUS_INIT_DELAY_MS 1000
#define CFG_STATUS_INTERVAL_MS   60000
#define CFG_MAX_ADV_NAME_LEN     29U /* 2B AD header + 29B name = 31B Scan Response max */

APP_TIMER_DEF(m_cfg_update_timer_id);
APP_TIMER_DEF(m_cfg_status_timer_id);

typedef enum
{
    CFG_REQ_MOTION_DATA_GET = 0x01,
	CFG_REQ_MOTION_DATA_SET,
	CFG_REQ_BATT_VOLT_GET,
	CFG_REQ_CALLING,
	CFG_REQ_NONE = 0xff
}eCfgReqType_t;

typedef struct
{
	uint8_t advName[BLE_IPS_MAX_CUS_NAME_CHAR_LEN];
	uint8_t advNameLen;
	uint32_t advNameInitFlg;
}stBleCfg_t;

typedef struct
{
	uint8_t data[CFG_MOTION_DATA_SIZE];
	uint32_t initFlg;
}stMotionCfg_t;

typedef struct
{
	stBleCfg_t ble;
	stMotionCfg_t motion;
}stCfgStorage_t;

typedef struct __attribute__((packed)) 
{
	uint8_t	data[CFG_MOTION_DATA_SIZE];
}stRespMotion_t;

typedef struct __attribute__((packed)) 
{
	uint8_t	voltHigh;
	uint8_t	voltLow;
}stRespBatt;

typedef struct __attribute__((packed)) 
{
	uint8_t header;
	uint8_t type;
	uint8_t errCode;
    union 
    {
		stRespMotion_t motion;
		stRespBatt batt;
    }__attribute__((packed)) para;
}stCfgRespPkt_t;

typedef struct
{
	eCfgReqType_t type;
	uint8_t paraLen;
	uint8_t para[CFG_REQ_PARA_MAX_LEN];
}stCfgReqPkt_t;

static stKitFifoStruct_t cfgReqQueue;
static stCfgReqPkt_t cfgReqBuf[CFG_REQ_QUEUE_SIZE];
static stCfgRespPkt_t cfgRespPkt = 
{
	.header = CFG_REQ_HEADER,
	.type = CFG_REQ_NONE,
	.errCode = CFG_RESP_SENSOR_FAIL,
	.para = {0}
};

static stCfgStorage_t config;
/* Toggled from SoftDevice event context (connect/disconnect), read by thread-mode Cfg_Process. */
static volatile bool cfgLoopStart = false;
static volatile bool cfgStatusPushPending = false;
static volatile bool cfgFlashWritePending = false;

static void cfg_send_status_pkt(void)
{
	uint8_t pkt[26];
	uint16_t volt = Batt_GetVoltage();

	if(Ble_GetState() != BLE_STATE_CONNECTED)
	{
		return;
	}

	pkt[0] = 0xDD;
	pkt[1] = 0xFE;
	pkt[2] = 0xAA;
	pkt[3] = FW_VERSION_MAJOR;
	pkt[4] = FW_VERSION_MINOR;
	pkt[5] = HW_VERSION_MAJOR;
	pkt[6] = HW_VERSION_MINOR;
	pkt[7] = (uint8_t)(volt >> 8);
	pkt[8] = (uint8_t)(volt & 0xFF);
	pkt[9] = Batt_GetLevel();
	memcpy(&pkt[10], config.motion.data, CFG_MOTION_DATA_SIZE);

	Ble_NusSendData(pkt, sizeof(pkt));
}

static void cfg_status_timer_handle(void * p_context)
{
	(void)p_context;
	cfgStatusPushPending = true;
}

void Cfg_TriggerStatusPush(void)
{
	cfgStatusPushPending = true;
	if(cfgLoopStart)
	{
		app_timer_stop(m_cfg_status_timer_id);
		app_timer_start(m_cfg_status_timer_id, APP_TIMER_TICKS(CFG_STATUS_INTERVAL_MS), NULL);
	}
}

static void cfg_update_handle(void * p_context)
{
	(void)p_context;
	cfgFlashWritePending = true;
}

static void motion_data_get(void) 
{	
	cfgRespPkt.type = CFG_REQ_MOTION_DATA_GET;	
	cfgRespPkt.errCode = CFG_RESP_SUCCESS;
	memcpy(cfgRespPkt.para.motion.data, config.motion.data, CFG_MOTION_DATA_SIZE);
	Ble_NusSendData((uint8_t *)&cfgRespPkt, sizeof(stRespMotion_t) + CFG_RESP_HEADER_TYPE_ERR_LEN);
}

static void motion_data_set(const uint8_t *pBuf, uint8_t len) 
{	 
	cfgRespPkt.type = CFG_REQ_MOTION_DATA_SET;
	if(len != 2)
	{
		cfgRespPkt.errCode = CFG_RESP_PARAM_ERROR;
	}
	else
	{
		switch(pBuf[0])
		{
			case 0x00:
				config.motion.data[0] = pBuf[1];
				if(pBuf[1] == 1)
				{
					Led_Ctrl(LED_ACT_YELLOW_TWINKLE, 0);
				}
				else
				{
					Led_Ctrl(LED_ACT_NONE, 0);
				}
				break;
				
			case 0x01:
				config.motion.data[1] = pBuf[1];
				if(pBuf[1] == 1)
				{
					Motor_Ctrl(MTR_ACT_SHORT_VIBRATE, 1);
				}
				else
				{
					Motor_Ctrl(MTR_ACT_NONE, 0);
				}
				break;
				
			default:
				break;
		}
		
		app_timer_start(m_cfg_update_timer_id, APP_TIMER_TICKS(CFG_UPDATE_TIMEOUT), NULL);
		cfgRespPkt.errCode = CFG_RESP_SUCCESS;
	}
	Ble_NusSendData((uint8_t *)&cfgRespPkt, CFG_RESP_HEADER_TYPE_ERR_LEN);
}

static void batt_volt_get(void) 
{	
	cfgRespPkt.type = CFG_REQ_BATT_VOLT_GET;	
	cfgRespPkt.errCode = CFG_RESP_SUCCESS;

	cfgRespPkt.para.batt.voltHigh = (uint8_t)(Batt_GetVoltage() >> 8);
	cfgRespPkt.para.batt.voltLow = (uint8_t)(Batt_GetVoltage() & 0xff);
	Ble_NusSendData((uint8_t *)&cfgRespPkt, sizeof(stRespBatt) + CFG_RESP_HEADER_TYPE_ERR_LEN);
}

#if defined(BOARD_XH_5102)	
static void calling(void) 
{	
	cfgRespPkt.type = CFG_REQ_CALLING;	
	cfgRespPkt.errCode = CFG_RESP_SUCCESS;

	Buzzer_Ctrl(BUZ_ACT_SERIAL_RING, 1);
	Ble_NusSendData((uint8_t *)&cfgRespPkt, CFG_RESP_HEADER_TYPE_ERR_LEN);
}
#endif

static void req_type_err(uint8_t type) 
{		
	cfgRespPkt.type = type;
	cfgRespPkt.errCode = CFG_RESP_UNKNOWN_CMD;
	Ble_NusSendData((uint8_t *)&cfgRespPkt, CFG_RESP_HEADER_TYPE_ERR_LEN);
}

bool Cfg_Process(void)
{
	stCfgReqPkt_t req;
	bool didWork = false;

	if(cfgFlashWritePending)
	{
		cfgFlashWritePending = false;
		if (Flash_Write((uint32_t)CFG_STORE_ADDR, (void const *)(&config), sizeof(stCfgStorage_t)))
		{
			KIT_LOG(TAG, "Update success!");
		}
		else
		{
			KIT_LOG(TAG, "Update failed!");
		}
		didWork = true;
	}

	if(cfgStatusPushPending)
	{
		cfgStatusPushPending = false;
		cfg_send_status_pkt();
		if(cfgLoopStart)
		{
			app_timer_start(m_cfg_status_timer_id, APP_TIMER_TICKS(CFG_STATUS_INTERVAL_MS), NULL);
		}
		didWork = true;
	}

	if(!cfgLoopStart)
	{
		return didWork;
	}
	
	if(!Kit_FifoStructOut(&cfgReqQueue, (void *)&req, 1)) 
	{
		return didWork;
	}
		
	switch(req.type) 
	{			
		case CFG_REQ_MOTION_DATA_GET:
			KIT_LOG(TAG, "CFG_REQ_MOTION_DATA_GET.");
			motion_data_get();
			break;
			
		case CFG_REQ_MOTION_DATA_SET:
			KIT_LOG(TAG, "CFG_REQ_MOTION_DATA_SET.");
			motion_data_set(req.para, req.paraLen);
			break;
			
		case CFG_REQ_BATT_VOLT_GET:
			KIT_LOG(TAG, "CFG_REQ_BATT_VOLT_GET.");
			batt_volt_get();
			break;
			
		#if defined(BOARD_XH_5102)	
		case CFG_REQ_CALLING:
			KIT_LOG(TAG, "CFG_REQ_CALLING.");
			calling();
			break;
		#endif
		
		default:
			req_type_err((uint8_t)req.type);
			KIT_LOG(TAG, "Unkown cmd 0x%02x.", req.type);
			break;
	}
	return true;
}

void Cfg_ClearQueue(void)
{
	Kit_FifoStructClear(&cfgReqQueue);
}


void Cfg_PutReq(const uint8_t *pBuf, uint16_t len) 
{
	if (pBuf == NULL || len == 0 || !cfgLoopStart) 
	{
		KIT_LOG(TAG, "Put cmd: len = 0 or loop not start, return!");
		return;
	}
	if ((len - 1) > CFG_REQ_PARA_MAX_LEN)
	{
		KIT_LOG(TAG, "Put cmd: len = %d too long, return!", len);
		return;
	}
	
	eCfgReqType_t type = (eCfgReqType_t)pBuf[0];	
	
	stCfgReqPkt_t req = 
	{
		.type = type,
		.paraLen = len - 1,
	};
	
	memcpy(req.para, pBuf + 1, req.paraLen);
	
	if (!Kit_FifoStructIn(&cfgReqQueue, (void*)&req, 1)) 
	{
		KIT_LOG(TAG, "Cannot queue cmd 0x%02x.", type);
		return;
	}
}

void Cfg_StartLoop(void)
{
	if(!cfgLoopStart)
	{
		cfgLoopStart = true;
		cfgStatusPushPending = false;
		app_timer_start(m_cfg_status_timer_id, APP_TIMER_TICKS(CFG_STATUS_INIT_DELAY_MS), NULL);
		KIT_LOG(TAG, "Loop start!");
	}
}

void Cfg_StopLoop(void)
{
	Cfg_ClearQueue();
	if(cfgLoopStart)
	{
		cfgLoopStart = false;
		cfgStatusPushPending = false;
		app_timer_stop(m_cfg_status_timer_id);
		KIT_LOG(TAG, "Loop stop!");
	}
}

void Cfg_StorageLoad(void)
{
	bool flag = false;
	
	//fstorage calling must after stack init.
	Flash_Read(&config, CFG_STORE_ADDR, sizeof(config));
	if(config.ble.advNameInitFlg != CFG_INIT_FLG ||
	   config.ble.advNameLen == 0 ||
	   config.ble.advNameLen > BLE_IPS_MAX_CUS_NAME_CHAR_LEN)
	{
		config.ble.advNameLen = strlen(BLE_DEFAULT_NAME);
		memcpy(config.ble.advName, BLE_DEFAULT_NAME, config.ble.advNameLen);
		config.ble.advNameInitFlg = CFG_INIT_FLG;
		flag = true;
	}
	else if (config.ble.advNameLen > CFG_MAX_ADV_NAME_LEN)
	{
		config.ble.advNameLen = (uint8_t)CFG_MAX_ADV_NAME_LEN;
		flag = true;
	}
	
	if(config.motion.initFlg != CFG_INIT_FLG)
	{
		config.motion.data[0] = 1;
		config.motion.data[1] = 1;
		config.motion.initFlg = CFG_INIT_FLG;
		flag = true;
	}

	if(flag)
	{
		/* On failure the defaults stay in RAM and are written again on the next change. */
		(void)Flash_Write((uint32_t)CFG_STORE_ADDR, (void const *)(&config), sizeof(stCfgStorage_t));
	}
}

void Cfg_SetAdvName(const uint8_t *data, uint16_t len)
{
	if (data == NULL || len == 0)
	{
		return;
	}
	if (len > CFG_MAX_ADV_NAME_LEN)
	{
		len = CFG_MAX_ADV_NAME_LEN;
	}
	memcpy(config.ble.advName, data, len);
	//config.ble.advNameInitFlg = CFG_INIT_FLG;
	config.ble.advNameLen = (uint8_t)len;
	app_timer_start(m_cfg_update_timer_id, APP_TIMER_TICKS(CFG_UPDATE_TIMEOUT), NULL);
}

uint8_t* Cfg_GetAdvName(void)
{
	return config.ble.advName;
}

uint8_t Cfg_GetAdvNameLen(void)
{
	return config.ble.advNameLen;
}

uint8_t Cfg_GetMotionData0(void)
{
	return config.motion.data[0];
}

uint8_t Cfg_GetMotionData1(void)
{
	return config.motion.data[1];
}

void Cfg_Init(void)
{
    ret_code_t err_code;
	
	Kit_FifoStructCreate(&cfgReqQueue, (void*)cfgReqBuf, sizeof(cfgReqBuf), sizeof(stCfgReqPkt_t));
    err_code = app_timer_create(&m_cfg_update_timer_id, APP_TIMER_MODE_SINGLE_SHOT, cfg_update_handle);
    APP_ERROR_CHECK(err_code);
    err_code = app_timer_create(&m_cfg_status_timer_id, APP_TIMER_MODE_SINGLE_SHOT, cfg_status_timer_handle);
    APP_ERROR_CHECK(err_code);
	KIT_LOG(TAG, "Init OK!");
}


