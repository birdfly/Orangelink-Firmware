/* Linker script for OrangeLink Pro (nRF52810 + S112 SoftDevice)
 * Preserves user config/SN flash pages at 0x26000..0x27FFF and bootloader at 0x28000+.
 */
ENTRY(Reset_Handler)

__STACK_SIZE = 4736;
__HEAP_SIZE  = 0;

MEMORY
{
  FLASH  (rx)  : ORIGIN = 0x00019000, LENGTH = 0x0000D000 /* 52 KB ending at 0x26000 */
  RAM    (rwx) : ORIGIN = 0x20003600, LENGTH = 0x000029F0 /* 10736 B ending at 0x20005FF0 */
  NOINIT (rw)  : ORIGIN = 0x20005FF0, LENGTH = 0x00000010 /* 16 B above boot_xh_5102 0x20005180 zeroinit */
  UICR   (r)   : ORIGIN = 0x10001208, LENGTH = 0x00000004
}

SECTIONS
{
  .isr_vector :
  {
    . = ALIGN(4);
    KEEP(*(.isr_vector))
  } > FLASH

  .text :
  {
    *(.text*)
    KEEP(*(.init))
    KEEP(*(.fini))
    *(.rodata*)
    KEEP(*(.eh_frame*))
  } > FLASH

  .sdh_soc_observers :
  {
    . = ALIGN(4);
    PROVIDE(__start_sdh_soc_observers = .);
    KEEP(*(SORT(.sdh_soc_observers*)))
    PROVIDE(__stop_sdh_soc_observers = .);
  } > FLASH

  .sdh_ble_observers :
  {
    . = ALIGN(4);
    PROVIDE(__start_sdh_ble_observers = .);
    KEEP(*(SORT(.sdh_ble_observers*)))
    PROVIDE(__stop_sdh_ble_observers = .);
  } > FLASH

  .sdh_state_observers :
  {
    . = ALIGN(4);
    PROVIDE(__start_sdh_state_observers = .);
    KEEP(*(SORT(.sdh_state_observers*)))
    PROVIDE(__stop_sdh_state_observers = .);
  } > FLASH

  .sdh_stack_observers :
  {
    . = ALIGN(4);
    PROVIDE(__start_sdh_stack_observers = .);
    KEEP(*(SORT(.sdh_stack_observers*)))
    PROVIDE(__stop_sdh_stack_observers = .);
  } > FLASH

  .sdh_req_observers :
  {
    . = ALIGN(4);
    PROVIDE(__start_sdh_req_observers = .);
    KEEP(*(SORT(.sdh_req_observers*)))
    PROVIDE(__stop_sdh_req_observers = .);
  } > FLASH

  .nrf_balloc :
  {
    . = ALIGN(4);
    PROVIDE(__start_nrf_balloc = .);
    KEEP(*(.nrf_balloc*))
    PROVIDE(__stop_nrf_balloc = .);
  } > FLASH

  .nrf_queue :
  {
    . = ALIGN(4);
    PROVIDE(__start_nrf_queue = .);
    KEEP(*(.nrf_queue*))
    PROVIDE(__stop_nrf_queue = .);
  } > FLASH

  .pwr_mgmt_data :
  {
    . = ALIGN(4);
    PROVIDE(__start_pwr_mgmt_data = .);
    KEEP(*(SORT(.pwr_mgmt_data*)))
    PROVIDE(__stop_pwr_mgmt_data = .);
  } > FLASH

  .log_const_data :
  {
    . = ALIGN(4);
    PROVIDE(__start_log_const_data = .);
    KEEP(*(SORT(.log_const_data*)))
    PROVIDE(__stop_log_const_data = .);
  } > FLASH

  .log_backends :
  {
    . = ALIGN(4);
    PROVIDE(__start_log_backends = .);
    KEEP(*(SORT(.log_backends*)))
    PROVIDE(__stop_log_backends = .);
  } > FLASH

  .svc_data :
  {
    . = ALIGN(4);
    PROVIDE(__start_svc_data = .);
    KEEP(*(.svc_data*))
    PROVIDE(__stop_svc_data = .);
  } > FLASH

  .ARM.extab :
  {
    *(.ARM.extab* .gnu.linkonce.armextab.*)
  } > FLASH

  __exidx_start = .;
  .ARM.exidx :
  {
    *(.ARM.exidx* .gnu.linkonce.armexidx.*)
  } > FLASH
  __exidx_end = .;

  . = ALIGN(4);
  __etext = .;

  .data : AT(__etext)
  {
    . = ALIGN(4);
    __data_start__ = .;
    *(vtable)
    *(.data*)
    . = ALIGN(4);
    __data_end__ = .;
  } > RAM

  .fs_data : AT(__etext + SIZEOF(.data))
  {
    . = ALIGN(4);
    PROVIDE(__start_fs_data = .);
    KEEP(*(.fs_data*))
    PROVIDE(__stop_fs_data = .);
  } > RAM

  .log_dynamic_data : AT(__etext + SIZEOF(.data) + SIZEOF(.fs_data))
  {
    . = ALIGN(4);
    PROVIDE(__start_log_dynamic_data = .);
    KEEP(*(SORT(.log_dynamic_data*)))
    PROVIDE(__stop_log_dynamic_data = .);
    . = ALIGN(8);
  } > RAM

  .bss (NOLOAD) :
  {
    . = ALIGN(8);
    __bss_start__ = .;
    *(.bss*)
    *(COMMON)
    . = ALIGN(4);
    __bss_end__ = .;
  } > RAM

  .noinit (NOLOAD) :
  {
    . = ALIGN(4);
    __noinit_start__ = .;
    *(.noinit*)
    . = ALIGN(4);
    __noinit_end__ = .;
  } > NOINIT

  .heap (NOLOAD) :
  {
    . = ALIGN(8);
    __HeapBase = .;
    __end__ = .;
    PROVIDE(end = .);
    . = . + __HEAP_SIZE;
    __HeapLimit = .;
  } > RAM

  .stack_dummy (NOLOAD) :
  {
    . = ALIGN(8);
    . = . + __STACK_SIZE;
  } > RAM

  .uicr (NOLOAD) :
  {
    KEEP(*(.uicr*))
  } > UICR

  __StackTop = ORIGIN(RAM) + LENGTH(RAM);
  __StackLimit = __StackTop - __STACK_SIZE;
  PROVIDE(__stack = __StackTop);

  ASSERT(__StackLimit >= __bss_end__ + __HEAP_SIZE, "region RAM overflowed with stack")
  ASSERT(SIZEOF(.noinit) <= LENGTH(NOINIT), "region NOINIT overflowed")
  TotalFlashUsed = (__etext - ORIGIN(FLASH)) + SIZEOF(.data) + SIZEOF(.fs_data) + SIZEOF(.log_dynamic_data);
  ASSERT(TotalFlashUsed <= LENGTH(FLASH), "region FLASH overflowed")
}
