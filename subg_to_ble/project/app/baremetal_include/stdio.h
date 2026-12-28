#ifndef _BAREMETAL_STDIO_H
#define _BAREMETAL_STDIO_H
#include <stddef.h>
#include <stdarg.h>
int sprintf(char *buf, const char *fmt, ...);
int snprintf(char *buf, size_t n, const char *fmt, ...);
int vsnprintf(char *buf, size_t n, const char *fmt, va_list ap);
int printf(const char *fmt, ...);
#endif
