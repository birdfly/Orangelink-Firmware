/* Host replacement: critical regions are observable so tests can assert HVX runs inside one. */
#ifndef APP_UTIL_PLATFORM_H__
#define APP_UTIL_PLATFORM_H__
extern int g_host_crit_depth;
#define CRITICAL_REGION_ENTER() do { g_host_crit_depth++; } while (0)
#define CRITICAL_REGION_EXIT()  do { g_host_crit_depth--; } while (0)
#ifndef __DMB
#define __DMB() __asm__ volatile("" ::: "memory")
#endif
#endif
