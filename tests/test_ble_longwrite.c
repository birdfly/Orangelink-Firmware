/*
 * Host test for IPS Data Long Writes (GitHub Issue #2) against PRODUCTION code:
 *   nrf_ble_qwr.c (SDK, with the BUF_NOAUTH path) + ble_ips.c + app_aps.c (+ 4b6b/manchester/kit_*).
 * Only the SoftDevice (sd_* SVCs), link-context lookup, timers and the radio layer are stubbed.
 *
 * The SoftDevice is modelled after the S112 "GATTS Queued Writes: App handled, no attributes
 * require authorization" (BUF_NOAUTH) sequence used by the IPS Data characteristic (wr_auth = 0):
 *   BLE_EVT_USER_MEM_REQUEST -> app replies with its block -> Prepare Write chunks are stored in the
 *   block as {handle, offset, len, value} -> BLE_GATTS_EVT_WRITE(op = EXEC_WRITE_REQ_NOW | CANCEL)
 *   -> BLE_EVT_USER_MEM_RELEASE.
 * No RW_AUTHORIZE_REQUEST is raised and sd_ble_gatts_rw_authorize_reply() must never be called.
 * The handle carried by the EXEC event is exercised both as BLE_GATT_HANDLE_INVALID and as the
 * Data value handle, because the S112 headers do not document which one is reported.
 *
 * The test IPS data handler is the production glue in app_ble.c (ips_data_handler ->
 * Aps_PutCmd) and the QWR callback is app_ble.c nrf_qwr_evt_handler (-> ble_ips_on_qwr_evt);
 * both are one-line delegations reproduced here because app_ble.c needs the full SoftDevice.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sdk_common.h"
#include "ble.h"
#include "ble_ips.h"
#include "nrf_ble_qwr.h"
#include "app_aps.h"
#include "app_subg.h"
#include "app_ble.h"
#include "app_timer.h"

#define CONN 0x0001
#define MTU23_CHUNK (23 - 5) /* ATT_MTU 23: Prepare Write Request carries MTU - 5 value bytes */

static int g_failures = 0;
#define EXPECT(cond, name, msg) do { \
    if (!(cond)) { printf("FAIL [%s]: %s\n", (name), (msg)); g_failures++; } \
    else { printf("PASS [%s]\n", (name)); } \
} while (0)

int g_host_crit_depth = 0;

/* ------------------------------------------------------------------ SoftDevice stubs */
static uint16_t s_next_handle = 0x0010;
static ble_user_mem_block_t s_sd_mem;          /* block handed over by sd_ble_user_mem_reply */
static int s_user_mem_replies = 0;
static int s_auth_replies = 0;
static uint32_t s_hvx_ret = NRF_SUCCESS;
static int s_hvx_calls = 0;
static int s_hvx_crit_depth = 0;
static bool s_hvx_saw_pending = false;
static ble_ips_client_context_t s_client_ctx;

BLE_LINK_CTX_MANAGER_DEF(m_ips_link_ctx_storage, 1, sizeof(ble_ips_client_context_t));
static ble_ips_t m_ips = { .p_link_ctx_storage = &m_ips_link_ctx_storage };
static nrf_ble_qwr_t m_qwr;
static uint8_t m_qwr_buf[384] __attribute__((aligned(4)));   /* same size as app_ble.c */

uint32_t sd_ble_uuid_vs_add(ble_uuid128_t const *p_vs_uuid, uint8_t *p_uuid_type)
{ (void)p_vs_uuid; *p_uuid_type = BLE_UUID_TYPE_VENDOR_BEGIN; return NRF_SUCCESS; }

uint32_t sd_ble_gatts_service_add(uint8_t type, ble_uuid_t const *p_uuid, uint16_t *p_handle)
{ (void)type; (void)p_uuid; *p_handle = s_next_handle++; return NRF_SUCCESS; }

uint32_t sd_ble_gatts_characteristic_add(uint16_t service_handle, ble_gatts_char_md_t const *p_char_md,
                                         ble_gatts_attr_t const *p_attr_char_value,
                                         ble_gatts_char_handles_t *p_handles)
{
    (void)service_handle; (void)p_attr_char_value;
    memset(p_handles, 0, sizeof(*p_handles));
    s_next_handle++;                                   /* declaration */
    p_handles->value_handle = s_next_handle++;
    if (p_char_md->p_cccd_md != NULL) p_handles->cccd_handle = s_next_handle++;
    if (p_char_md->p_char_user_desc != NULL) p_handles->user_desc_handle = s_next_handle++;
    return NRF_SUCCESS;
}

uint32_t sd_ble_gatts_descriptor_add(uint16_t char_handle, ble_gatts_attr_t const *p_attr, uint16_t *p_handle)
{ (void)char_handle; (void)p_attr; *p_handle = s_next_handle++; return NRF_SUCCESS; }

uint32_t sd_ble_gatts_value_get(uint16_t conn_handle, uint16_t handle, ble_gatts_value_t *p_value)
{ (void)conn_handle; (void)handle; memset(p_value->p_value, 0, p_value->len); return NRF_SUCCESS; }

static uint16_t s_last_val_set_conn = 0xFFFF;
static uint16_t s_last_val_set_handle = 0;
static uint16_t s_last_val_set_len = 0;
static uint8_t  s_last_val_set_buf[64];
static int      s_val_set_calls = 0;

uint32_t sd_ble_gatts_value_set(uint16_t conn_handle, uint16_t handle, ble_gatts_value_t *p_value)
{
    s_last_val_set_conn = conn_handle;
    s_last_val_set_handle = handle;
    s_last_val_set_len = p_value->len;
    if (p_value->p_value && p_value->len <= sizeof(s_last_val_set_buf))
    {
        memcpy(s_last_val_set_buf, p_value->p_value, p_value->len);
    }
    s_val_set_calls++;
    return NRF_SUCCESS;
}

uint32_t sd_ble_gatts_hvx(uint16_t conn_handle, ble_gatts_hvx_params_t const *p_hvx_params)
{
    (void)conn_handle; (void)p_hvx_params;
    s_hvx_calls++;
    s_hvx_crit_depth = g_host_crit_depth;
    s_hvx_saw_pending = m_ips.pending_resp_cnt_notify;
    return s_hvx_ret;
}

uint32_t sd_ble_user_mem_reply(uint16_t conn_handle, ble_user_mem_block_t const *p_block)
{
    (void)conn_handle;
    s_sd_mem = *p_block;
    s_user_mem_replies++;
    return NRF_SUCCESS;
}

uint32_t sd_ble_gatts_rw_authorize_reply(uint16_t conn_handle, ble_gatts_rw_authorize_reply_params_t const *p)
{ (void)conn_handle; (void)p; s_auth_replies++; return NRF_SUCCESS; }

ret_code_t blcm_link_ctx_get(blcm_link_ctx_storage_t const * const p_link_ctx_storage,
                             uint16_t const conn_handle, void ** const pp_ctx_data)
{
    (void)p_link_ctx_storage;
    if (conn_handle != CONN) { *pp_ctx_data = NULL; return NRF_ERROR_NOT_FOUND; }
    *pp_ctx_data = &s_client_ctx;
    return NRF_SUCCESS;
}

uint32_t app_timer_create(app_timer_id_t const *p_id, int mode, app_timer_timeout_handler_t handler)
{ (void)mode; (*p_id)->handler = handler; return NRF_SUCCESS; }
uint32_t app_timer_start(app_timer_id_t id, uint32_t ticks, void *p_context)
{ (void)ticks; id->ctx = p_context; id->running = 1; return NRF_SUCCESS; }
uint32_t app_timer_stop(app_timer_id_t id) { id->running = 0; return NRF_SUCCESS; }

void Kit_PrintBytes(const char *pTag, const char *pMsg, const uint8_t *pBuf, uint16_t len)
{ (void)pTag; (void)pMsg; (void)pBuf; (void)len; }

/* ------------------------------------------------------------------ app_aps.c dependencies */
static uint8_t s_last_tx[256];
static uint16_t s_last_tx_len = 0;
static int s_tx_calls = 0;
static uint8_t s_last_resp[256];
static int s_last_resp_len = 0;
static int s_resp_calls = 0;

eBleState_t Ble_GetState(void) { return BLE_STATE_CONNECTED; }
void Ble_IpsNotifyRespCntAndSendData(uint8_t *data, int len)
{ memcpy(s_last_resp, data, (size_t)len); s_last_resp_len = len; s_resp_calls++; }
uint64_t Timer_GetCnt(void) { return 1000; }
void Wdt_FeedMain(void) {}
void Kit_DelayMs(uint32_t ms) { (void)ms; }
void Kit_DelayUs(uint32_t us) { (void)us; }

static eSubgMode_t s_mode = SUBG_MODE_MINIMED_NAS;
void Subg_SetMode(eSubgMode_t mode) { s_mode = mode; }
eSubgMode_t Subg_GetMode(void) { return s_mode; }
bool Subg_TxWithinBudget(uint8_t r, uint16_t i, uint16_t p) { (void)r; (void)i; (void)p; return true; }
static eSubgTxStatus_t capture_tx(uint8_t *pBuf, uint16_t len)
{ memcpy(s_last_tx, pBuf, len); s_last_tx_len = len; s_tx_calls++; return SUBG_TX_OK; }
eSubgTxStatus_t Subg_SendPkt(uint8_t *pBuf, uint16_t len, uint8_t r, uint16_t i, uint16_t p)
{ (void)r; (void)i; (void)p; return capture_tx(pBuf, len); }
eSubgTxStatus_t Subg_SendPktKeepAwake(uint8_t *pBuf, uint16_t len, uint8_t r, uint16_t i, uint16_t p)
{ (void)r; (void)i; (void)p; return capture_tx(pBuf, len); }
eSubgRxStatus_t Subg_GetPkt(uint8_t *b, uint8_t m, uint8_t *l, uint32_t t, uint8_t u)
{ (void)b; (void)m; (void)t; (void)u; *l = 0; return SUBG_RX_TIMEOUT; }
void Subg_SetFreq(uint32_t f) { (void)f; }
void Subg_CfgRf(void) {}
void Subg_Sleep(void) {}
int Subg_GetRssi(void) { return -70; }
uint16_t Subg_GetRxPktCnt(void) { return 0; }
uint16_t Subg_GetTxPktCnt(void) { return 0; }
void Subg_SetPreamble(uint16_t p) { (void)p; }
void Subg_SetPktLen(uint8_t l) { (void)l; }
void Subg_SetIntFlg(void) {}
void Subg_ClrIntFlg(void) {}

/* ------------------------------------------------------------------ production glue (app_ble.c) */
static int s_data_rx_events = 0;
static int s_name_rx_events = 0;
static uint8_t s_last_name_rx[64];
static uint16_t s_last_name_rx_len = 0;

static void ips_data_handler(ble_ips_evt_t *p_evt)
{
    if (p_evt->type == BLE_IPS_EVT_DATA_RX)
    {
        s_data_rx_events++;
        Aps_PutCmd(p_evt->params.rx_data.p_data, p_evt->params.rx_data.length, -60);
    }
    else if (p_evt->type == BLE_IPS_EVT_CUS_NAME_RX)
    {
        s_name_rx_events++;
        s_last_name_rx_len = p_evt->params.rx_data.length;
        if (s_last_name_rx_len <= sizeof(s_last_name_rx))
        {
            memcpy(s_last_name_rx, p_evt->params.rx_data.p_data, s_last_name_rx_len);
        }
    }
}

static uint16_t nrf_qwr_evt_handler(nrf_ble_qwr_t *p_qwr, nrf_ble_qwr_evt_t *p_evt)
{
    return ble_ips_on_qwr_evt(&m_ips, p_qwr, p_evt);
}

static void qwr_error_handler(uint32_t nrf_error) { printf("QWR error 0x%x\n", nrf_error); g_failures++; }

/* ------------------------------------------------------------------ SoftDevice event model */
static union { ble_evt_t evt; uint8_t raw[sizeof(ble_evt_t) + 256]; } s_evt_buf;
static bool s_dispatch_ips_first = false;

static void dispatch(void)
{
    /* Both observers are registered at priority 2 (NRF_BLE_QWR / BLE_IPS_BLE_OBSERVER_PRIO). */
    if (s_dispatch_ips_first)
    {
        ble_ips_on_ble_evt(&s_evt_buf.evt, &m_ips);
        nrf_ble_qwr_on_ble_evt(&s_evt_buf.evt, &m_qwr);
    }
    else
    {
        nrf_ble_qwr_on_ble_evt(&s_evt_buf.evt, &m_qwr);
        ble_ips_on_ble_evt(&s_evt_buf.evt, &m_ips);
    }
}

static void evt_connected(void)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_GAP_EVT_CONNECTED;
    s_evt_buf.evt.evt.gap_evt.conn_handle = CONN;
    nrf_ble_qwr_conn_handle_assign(&m_qwr, CONN);
    dispatch();
}

static void evt_disconnected(void)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_GAP_EVT_DISCONNECTED;
    s_evt_buf.evt.evt.gap_evt.conn_handle = CONN;
    dispatch();
}

static void evt_user_mem_request(void)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_EVT_USER_MEM_REQUEST;
    s_evt_buf.evt.evt.common_evt.conn_handle = CONN;
    s_evt_buf.evt.evt.common_evt.params.user_mem_request.type = BLE_USER_MEM_TYPE_GATTS_QUEUED_WRITES;
    s_sd_mem.p_mem = NULL;
    s_sd_mem.len = 0;
    dispatch();
}

static void evt_user_mem_release(void)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_EVT_USER_MEM_RELEASE;
    s_evt_buf.evt.evt.common_evt.conn_handle = CONN;
    s_evt_buf.evt.evt.common_evt.params.user_mem_release.type = BLE_USER_MEM_TYPE_GATTS_QUEUED_WRITES;
    s_evt_buf.evt.evt.common_evt.params.user_mem_release.mem_block = s_sd_mem;
    dispatch();
}

static void evt_write(uint16_t handle, uint8_t op, const uint8_t *data, uint16_t len)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_GATTS_EVT_WRITE;
    s_evt_buf.evt.evt.gatts_evt.conn_handle = CONN;
    s_evt_buf.evt.evt.gatts_evt.params.write.handle = handle;
    s_evt_buf.evt.evt.gatts_evt.params.write.op = op;
    s_evt_buf.evt.evt.gatts_evt.params.write.len = len;
    if (len) memcpy(s_evt_buf.evt.evt.gatts_evt.params.write.data, data, len);
    dispatch();
}

static void evt_hvn_tx_complete(void)
{
    memset(&s_evt_buf, 0, sizeof(s_evt_buf));
    s_evt_buf.evt.header.evt_id = BLE_GATTS_EVT_HVN_TX_COMPLETE;
    s_evt_buf.evt.evt.gatts_evt.conn_handle = CONN;
    s_evt_buf.evt.evt.gatts_evt.params.hvn_tx_complete.count = 1;
    dispatch();
}

/* SoftDevice side of one Prepare Write: append {handle, offset, len, value} to the user block. */
static uint16_t s_sd_pos = 0;
static bool sd_prepare_write(uint16_t handle, uint16_t offset, const uint8_t *data, uint16_t len)
{
    if (s_sd_mem.p_mem == NULL || (uint32_t)s_sd_pos + 6U + len > s_sd_mem.len) return false;
    uint8_t *p = s_sd_mem.p_mem + s_sd_pos;
    p[0] = (uint8_t)handle; p[1] = (uint8_t)(handle >> 8);
    p[2] = (uint8_t)offset; p[3] = (uint8_t)(offset >> 8);
    p[4] = (uint8_t)len;    p[5] = (uint8_t)(len >> 8);
    if (len) memcpy(p + 6, data, len);
    s_sd_pos = (uint16_t)(s_sd_pos + 6U + len);
    return true;
}

static void sd_begin_queue(void)
{
    evt_user_mem_request();
    s_sd_pos = 0;
}

/* A whole BUF_NOAUTH Long Write as the peer performs it with ATT_MTU 23. */
static bool sd_long_write(uint16_t handle, const uint8_t *data, uint16_t len, uint16_t exec_evt_handle)
{
    sd_begin_queue();
    for (uint16_t off = 0; off < len; off = (uint16_t)(off + MTU23_CHUNK))
    {
        uint16_t n = (uint16_t)((len - off) < MTU23_CHUNK ? (len - off) : MTU23_CHUNK);
        if (!sd_prepare_write(handle, off, data + off, n)) return false;
    }
    evt_write(exec_evt_handle, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    evt_user_mem_release();
    return true;
}

/* CMD_SEND_PKT frame of total length `total`: [total-1][0x04][chan][rep][intvl2][pre2][payload]. */
static uint16_t build_send_pkt(uint8_t *buf, uint16_t total, uint8_t seed)
{
    buf[0] = (uint8_t)(total - 1U);
    buf[1] = 0x04;
    memset(buf + 2, 0, 6);
    for (uint16_t i = 8; i < total; i++) buf[i] = (uint8_t)(seed + i * 7U) | 0x01U; /* never 0x00 */
    return (uint16_t)(total - 8U);
}

static void reset_counters(void)
{
    s_data_rx_events = 0; s_name_rx_events = 0; s_last_name_rx_len = 0;
    s_val_set_calls = 0; s_last_val_set_conn = 0xFFFF; s_last_val_set_handle = 0; s_last_val_set_len = 0;
    s_tx_calls = 0; s_last_tx_len = 0; s_resp_calls = 0; s_auth_replies = 0;
}

static bool mem_all_zero(void)
{
    for (uint16_t i = 0; i < sizeof(m_qwr_buf); i++) if (m_qwr_buf[i] != 0) return false;
    return true;
}

static void setup(void)
{
    ble_ips_init_t ips_init = { .data_handler = ips_data_handler };
    nrf_ble_qwr_init_t qwr_init;
    static const uint8_t name[] = "OrangePro";

    memset(&qwr_init, 0, sizeof(qwr_init));
    qwr_init.mem_buffer.p_mem = m_qwr_buf;
    qwr_init.mem_buffer.len = sizeof(m_qwr_buf);
    qwr_init.callback = nrf_qwr_evt_handler;
    qwr_init.error_handler = qwr_error_handler;

    if (nrf_ble_qwr_init(&m_qwr, &qwr_init) != NRF_SUCCESS ||
        ble_ips_init(&m_ips, &ips_init, (uint8_t *)name, (uint8_t)(sizeof(name) - 1)) != NRF_SUCCESS ||
        nrf_ble_qwr_attr_register(&m_qwr, m_ips.data_char_handles.value_handle) != NRF_SUCCESS ||
        nrf_ble_qwr_attr_register(&m_qwr, m_ips.cus_name_char_handles.value_handle) != NRF_SUCCESS)
    {
        printf("setup failed\n");
        exit(2);
    }
    Aps_Init();
    Aps_StartLoop();
    evt_connected();
}

int main(void)
{
    uint8_t cmd[300];
    uint16_t payload_len;

    setvbuf(stdout, NULL, _IONBF, 0); /* keep output if a sanitizer aborts */
    printf("=== OrangeLink Pro IPS Long Write (real nrf_ble_qwr.c + ble_ips.c + app_aps.c) ===\n");
    setup();
    const uint16_t DATA_H = m_ips.data_char_handles.value_handle;
    const uint16_t NAME_H = m_ips.cus_name_char_handles.value_handle;
    const uint16_t LED_H  = m_ips.led_mode_char_handles.value_handle;

    /* 1. 122 B command, MTU 23 (7 chunks), EXEC event handle = BLE_GATT_HANDLE_INVALID */
    reset_counters();
    payload_len = build_send_pkt(cmd, 122, 0x11);
    bool queued = sd_long_write(DATA_H, cmd, 122, BLE_GATT_HANDLE_INVALID);
    bool processed = Aps_Process();
    EXPECT(queued && s_user_mem_replies >= 1 && s_data_rx_events == 1 && processed &&
           s_tx_calls == 1 && s_last_tx_len == payload_len && memcmp(s_last_tx, cmd + 8, payload_len) == 0 &&
           s_resp_calls == 1 && s_last_resp[0] == 0xDD && s_auth_replies == 0,
           "longwrite_mtu23_122B_reaches_aps_putcmd",
           "122 B BUF_NOAUTH Long Write was not reassembled into exactly one CMD_SEND_PKT");

    /* 2. 244 B command (14 chunks, 328/384 B of user memory), EXEC event handle = Data handle */
    reset_counters();
    payload_len = build_send_pkt(cmd, 244, 0x23);
    queued = sd_long_write(DATA_H, cmd, 244, DATA_H);
    processed = Aps_Process();
    EXPECT(queued && s_data_rx_events == 1 && processed && s_tx_calls == 1 &&
           s_last_tx_len == payload_len && memcmp(s_last_tx, cmd + 8, payload_len) == 0 &&
           s_last_resp[0] == 0xDD && s_auth_replies == 0,
           "longwrite_mtu23_244B_exec_handle_is_data",
           "244 B Long Write (EXEC event reporting the Data handle) was lost or duplicated");

    /* 3. Second consecutive (shorter) Long Write must not see stale chunks of the 244 B one */
    reset_counters();
    payload_len = build_send_pkt(cmd, 40, 0x35);
    queued = sd_long_write(DATA_H, cmd, 40, BLE_GATT_HANDLE_INVALID);
    processed = Aps_Process();
    EXPECT(queued && s_data_rx_events == 1 && processed && s_tx_calls == 1 &&
           s_last_tx_len == payload_len && memcmp(s_last_tx, cmd + 8, payload_len) == 0,
           "longwrite_second_consecutive_identical",
           "Second consecutive Long Write differed (stale QWR state/memory)");

    /* 3b. Same again with IPS observer dispatched before QWR (observer order independence) */
    reset_counters();
    s_dispatch_ips_first = true;
    payload_len = build_send_pkt(cmd, 60, 0x47);
    queued = sd_long_write(DATA_H, cmd, 60, DATA_H);
    processed = Aps_Process();
    s_dispatch_ips_first = false;
    EXPECT(queued && s_data_rx_events == 1 && processed && s_last_tx_len == payload_len &&
           memcmp(s_last_tx, cmd + 8, payload_len) == 0,
           "longwrite_observer_order_independent",
           "Long Write result depended on SDH observer order");

    /* 4. CANCEL: nothing forwarded; a later EXEC_NOW without a new queue is not replayed */
    reset_counters();
    build_send_pkt(cmd, 50, 0x59);
    sd_begin_queue();
    sd_prepare_write(DATA_H, 0, cmd, 18);
    sd_prepare_write(DATA_H, 18, cmd + 18, 18);
    sd_prepare_write(DATA_H, 36, cmd + 36, 14);
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_CANCEL, NULL, 0);
    evt_user_mem_release();
    bool cancel_clean = (s_data_rx_events == 0) && mem_all_zero();
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    EXPECT(cancel_clean && s_data_rx_events == 0 && !Aps_Process() && s_auth_replies == 0,
           "longwrite_cancel_cleanup",
           "Cancelled Long Write was forwarded or replayed by a later EXEC");

    /* 4b. CANCEL without USER_MEM_RELEASE, then stray EXEC_NOW: still not replayed */
    reset_counters();
    sd_begin_queue();
    sd_prepare_write(DATA_H, 0, cmd, 18);
    sd_prepare_write(DATA_H, 18, cmd + 18, 18);
    sd_prepare_write(DATA_H, 36, cmd + 36, 14);
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_CANCEL, NULL, 0);
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    EXPECT(s_data_rx_events == 0 && !Aps_Process(),
           "longwrite_cancel_then_stray_exec_not_replayed",
           "EXEC_NOW after CANCEL (same block, no release) replayed the cancelled command");
    evt_user_mem_release();

    /* 4c. After cancel, a fresh Long Write works */
    reset_counters();
    payload_len = build_send_pkt(cmd, 90, 0x61);
    queued = sd_long_write(DATA_H, cmd, 90, BLE_GATT_HANDLE_INVALID);
    processed = Aps_Process();
    EXPECT(queued && s_data_rx_events == 1 && processed && s_last_tx_len == payload_len &&
           memcmp(s_last_tx, cmd + 8, payload_len) == 0,
           "longwrite_after_cancel_works",
           "Long Write after a cancelled one failed");

    /* 5. DISCONNECTED mid-queue: block wiped, nothing forwarded, reconnect + fresh write works */
    reset_counters();
    build_send_pkt(cmd, 70, 0x73);
    sd_begin_queue();
    sd_prepare_write(DATA_H, 0, cmd, 18);
    sd_prepare_write(DATA_H, 18, cmd + 18, 18);
    evt_disconnected();
    bool disc_clean = mem_all_zero() && s_data_rx_events == 0;
    evt_connected();
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    bool no_replay = (s_data_rx_events == 0);
    payload_len = build_send_pkt(cmd, 70, 0x74);
    queued = sd_long_write(DATA_H, cmd, 70, BLE_GATT_HANDLE_INVALID);
    processed = Aps_Process();
    EXPECT(disc_clean && no_replay && queued && s_data_rx_events == 1 && processed &&
           s_last_tx_len == payload_len && memcmp(s_last_tx, cmd + 8, payload_len) == 0,
           "longwrite_disconnect_cleanup",
           "Disconnect during a Long Write left stale state or broke the next one");

    /* 6. Unregistered-handle guard: LED mode handle is never forwarded */
    reset_counters();
    {
        const uint8_t junk[25] = "NotARegisteredQwrHandle!";
        queued = sd_long_write(LED_H, junk, 25, BLE_GATT_HANDLE_INVALID);
        EXPECT(queued && s_data_rx_events == 0 && s_name_rx_events == 0 && !Aps_Process(),
               "longwrite_unregistered_handle_ignored",
               "Queued write to an unregistered characteristic was forwarded");
    }

    /* 6a. CUS_NAME Long Write: 28 B & 30 B succeed and update GATT DB; 31 B rejected */
    reset_counters();
    {
        const uint8_t name28[] = "OrangeLinkProCustomName12345"; /* 28 bytes */
        queued = sd_long_write(NAME_H, name28, 28, BLE_GATT_HANDLE_INVALID);
        EXPECT(queued && s_data_rx_events == 0 && s_name_rx_events == 1 &&
               s_last_name_rx_len == 28 && memcmp(s_last_name_rx, name28, 28) == 0 &&
               s_val_set_calls == 1 && s_last_val_set_conn == BLE_CONN_HANDLE_INVALID &&
               s_last_val_set_handle == NAME_H && s_last_val_set_len == 28 &&
               memcmp(s_last_val_set_buf, name28, 28) == 0,
               "cus_name_longwrite_28B_and_db_update",
               "28 B CUS_NAME Long Write failed or did not update GATT DB");
    }
    reset_counters();
    {
        const uint8_t name30[] = "012345678901234567890123456789"; /* 30 bytes */
        queued = sd_long_write(NAME_H, name30, 30, NAME_H);
        EXPECT(queued && s_name_rx_events == 1 && s_last_name_rx_len == 30 &&
               memcmp(s_last_name_rx, name30, 30) == 0 && s_val_set_calls == 1,
               "cus_name_longwrite_30B_ok",
               "30 B CUS_NAME Long Write (exact max) failed");
    }
    reset_counters();
    {
        const uint8_t name31[] = "012345678901234567890123456789X"; /* 31 bytes */
        queued = sd_long_write(NAME_H, name31, 31, BLE_GATT_HANDLE_INVALID);
        EXPECT(queued && s_name_rx_events == 0 && s_val_set_calls == 0,
               "cus_name_longwrite_31B_rejected",
               "31 B CUS_NAME Long Write (> max 30 B) was accepted");
    }

    /* 6b. Mixed queue: Data + CUS_NAME both reassembled cleanly to their own events */
    reset_counters();
    payload_len = build_send_pkt(cmd, 30, 0x85);
    sd_begin_queue();
    sd_prepare_write(NAME_H, 0, (const uint8_t *)"Name", 4);
    sd_prepare_write(DATA_H, 0, cmd, 18);
    sd_prepare_write(NAME_H, 4, (const uint8_t *)"XY", 2);
    sd_prepare_write(DATA_H, 18, cmd + 18, 12);
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    evt_user_mem_release();
    processed = Aps_Process();
    EXPECT(s_data_rx_events == 1 && processed && s_last_tx_len == payload_len &&
           memcmp(s_last_tx, cmd + 8, payload_len) == 0 &&
           s_name_rx_events == 1 && s_last_name_rx_len == 6 &&
           memcmp(s_last_name_rx, "NameXY", 6) == 0,
           "longwrite_mixed_data_and_cus_name",
           "Mixed Data + CUS_NAME queue did not deliver each attribute accurately");

    /* 7. Chunk validation: gap, out-of-order, zero-length, 245 B oversize, malformed length */
    struct { const char *name; uint16_t off[3]; uint16_t len[3]; int n; } bad[] = {
        { "longwrite_rejects_gap",          {0, 20, 0},   {18, 18, 0}, 2 },
        { "longwrite_rejects_out_of_order", {18, 0, 0},   {18, 18, 0}, 2 },
        { "longwrite_rejects_zero_len",     {0, 18, 18},  {18, 0, 18}, 3 },
        { "longwrite_rejects_245B",         {0, 200, 0},  {200, 45, 0}, 2 },
    };
    uint8_t big[260];
    memset(big, 0x5A, sizeof(big));
    for (size_t k = 0; k < sizeof(bad) / sizeof(bad[0]); k++)
    {
        reset_counters();
        sd_begin_queue();
        for (int c = 0; c < bad[k].n; c++) sd_prepare_write(DATA_H, bad[k].off[c], big, bad[k].len[c]);
        evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
        evt_user_mem_release();
        EXPECT(s_data_rx_events == 0 && !Aps_Process(), bad[k].name, "Invalid chunk layout was forwarded");
    }

    reset_counters();
    sd_begin_queue();
    sd_prepare_write(DATA_H, 0, big, 18);
    /* Corrupt the entry length so it runs past the 384 B block (bounds check in value_get) */
    s_sd_mem.p_mem[4] = 0xF0; s_sd_mem.p_mem[5] = 0x01;
    evt_write(BLE_GATT_HANDLE_INVALID, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, NULL, 0);
    evt_user_mem_release();
    EXPECT(s_data_rx_events == 0 && !Aps_Process(),
           "longwrite_rejects_entry_past_block",
           "Entry running past the user memory block was parsed");

    /* 8. Single Write Request still works, and a Data-handle EXEC event carries no payload */
    reset_counters();
    payload_len = build_send_pkt(cmd, 20, 0x91);
    evt_write(DATA_H, BLE_GATTS_OP_WRITE_REQ, cmd, 20);
    processed = Aps_Process();
    evt_write(DATA_H, BLE_GATTS_OP_EXEC_WRITE_REQ_NOW, cmd, 20);   /* no armed queue: ignored */
    EXPECT(processed && s_data_rx_events == 1 && s_last_tx_len == payload_len &&
           memcmp(s_last_tx, cmd + 8, payload_len) == 0 && !Aps_Process(),
           "single_write_req_unchanged",
           "Plain WRITE_REQ path changed or an unarmed EXEC event was forwarded");

    /* 9. Response Count notify: HVX inside a critical region, pending kept on RESOURCES,
     *    retried on HVN_TX_COMPLETE, cleared on success / unsubscribe (real ble_ips.c). */
    {
        const uint8_t cccd_on[2] = {0x01, 0x00};
        const uint8_t cccd_off[2] = {0x00, 0x00};
        evt_write(m_ips.res_cnt_char_handles.cccd_handle, BLE_GATTS_OP_WRITE_REQ, cccd_on, 2);
        s_hvx_calls = 0;
        s_hvx_ret = NRF_ERROR_RESOURCES;
        uint32_t rc = ble_ips_response_cnt_notify(&m_ips);
        EXPECT(rc == NRF_ERROR_RESOURCES && m_ips.pending_resp_cnt_notify && s_hvx_saw_pending &&
               s_hvx_crit_depth > 0 && g_host_crit_depth == 0,
               "ips_hvx_resources_sets_pending_in_crit",
               "RESOURCES did not keep pending=true with HVX inside the critical region");
        s_hvx_ret = NRF_SUCCESS;
        evt_hvn_tx_complete();
        EXPECT(s_hvx_calls == 2 && !m_ips.pending_resp_cnt_notify,
               "ips_hvx_retry_on_tx_complete_clears_pending",
               "HVN_TX_COMPLETE did not retry the pending notification and clear it");
        m_ips.pending_resp_cnt_notify = true;
        evt_write(m_ips.res_cnt_char_handles.cccd_handle, BLE_GATTS_OP_WRITE_REQ, cccd_off, 2);
        EXPECT(!ble_ips_process(&m_ips) && !m_ips.pending_resp_cnt_notify,
               "ips_hvx_unsubscribed_clears_pending",
               "Pending notification not cleared after unsubscribe");
    }

    printf("=== Long Write Summary: %d failure(s) ===\n", g_failures);
    return g_failures == 0 ? 0 : 1;
}
