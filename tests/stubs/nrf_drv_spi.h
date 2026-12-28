#ifndef NRF_DRV_SPI_H
#define NRF_DRV_SPI_H
#include "host_stubs.h"
#define NRF_DRV_SPI_PIN_NOT_USED 0xFF
#define SPI_DEFAULT_CONFIG_IRQ_PRIORITY 6
#define NRF_DRV_SPI_FREQ_4M 0
#define NRF_DRV_SPI_MODE_0 0
#define NRF_DRV_SPI_BIT_ORDER_MSB_FIRST 0
typedef struct { int inst; } nrf_drv_spi_t;
#define NRF_DRV_SPI_INSTANCE(n) { .inst = (n) }
typedef struct {
    uint8_t sck_pin, mosi_pin, miso_pin, ss_pin, irq_priority, orc;
    int frequency, mode, bit_order;
} nrf_drv_spi_config_t;
uint32_t nrf_drv_spi_init(nrf_drv_spi_t const *p_inst, nrf_drv_spi_config_t const *p_cfg, void *handler, void *ctx);
void nrf_drv_spi_uninit(nrf_drv_spi_t const *p_inst);
uint32_t nrf_drv_spi_transfer(nrf_drv_spi_t const *p_inst, uint8_t const *p_tx, uint16_t tx_len, uint8_t *p_rx, uint16_t rx_len);
#endif
