#ifndef APP_UTIL_PLATFORM_H
#define APP_UTIL_PLATFORM_H
#include "host_stubs.h"
#define CRITICAL_REGION_ENTER() do {} while(0)
#define CRITICAL_REGION_EXIT()  do {} while(0)
#ifndef __DMB
#define __DMB() __asm__ volatile("" ::: "memory")
#endif
#ifndef __ALIGN
#define __ALIGN(n) __attribute__((aligned(n)))
#endif
#endif
