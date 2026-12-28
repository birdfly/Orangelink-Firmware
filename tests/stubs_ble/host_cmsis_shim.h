/* Force-included when compiling real nRF5 SDK sources on the host: nrf.h skips the device/CMSIS
 * headers on __APPLE__/__unix hosts, so provide the few CMSIS intrinsics the SDK headers use. */
#ifndef HOST_CMSIS_SHIM_H
#define HOST_CMSIS_SHIM_H
#define __STATIC_INLINE static inline
#define __STATIC_FORCEINLINE static inline
#define __REV(x) __builtin_bswap32(x)
#endif
