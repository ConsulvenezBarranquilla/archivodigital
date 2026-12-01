# Auditoría de Vercel Fluid Active CPU — archivodigital

**Estado:** auditoría cuantitativa de solo lectura  
**Período:** 2026-11-01 00:00:00 UTC (incluido) a 2026-12-01 00:00:00 UTC (excluido)  
**Consulta ejecutada:** 2026-12-01, con Vercel CLI 68.1.0

## Resumen ejecutivo

Vercel devolvió métricas para **79 Function Routes** en el intervalo consultado. La suma de Active CPU es **10.004.518 ms**, equivalente a **2 h 46 min 44.5 s**, en **54.515 invocaciones**. El consumo queda **2.595.482 ms (0 h 43 min 15.5 s) por debajo** del objetivo de 12.600.000 ms (3 h 30 min): el consumo medido equivale al **79,4%** del objetivo.

La referencia previa de aproximadamente 4 h 50 min corresponde a un dato agregado observado anteriormente y no se volvió a consultar como métrica de facturación. La consulta de métricas de Function Invocations no debe suponerse idéntica al agregado facturable de Fluid Active CPU.

Las tres rutas del Turnero acumulan **5.523.479 ms (1 h 32 min 3.5 s)**, un **55,2%** del Active CPU medido. Las dos rutas SSE son las primeras del ranking. Sus duraciones P75/P95 se sitúan cerca de 240.000 ms, pero su Active CPU medio es respectivamente 476,8 ms y 1.184,9 ms por invocación. Duración de conexión y CPU activa son medidas diferentes.

Para Google Sheets, Vercel registró **52.214 llamadas externas a `sheets.googleapis.com`** con una suma de duración de solicitud de **20.098.913 ms (5 h 34 min 58.9 s)**. Esa duración acumulada de solicitudes externas no es Active CPU ni tiempo secuencial transcurrido.

## Identificación y alcance

- **Proyecto:** `archivodigital` — `prj_qne15LLvJNnOtyT2ezIEbgm6DehV`
- **Equipo propietario:** `consulvenezbarranquilla's projects` — `team_zFyCxxfnJCjmOCT0dES3dVE5`
- **Identidad confirmada por `vercel.cmd whoami`:** `consulvenezbarranquilla`
- **Plan comunicado para esta auditoría:** Vercel Pro (no se revalidó el plan por CLI).
- **Intervalo efectivo confirmado por Vercel:** 2026-11-01T00:00:00.000Z a 2026-12-01T00:00:00.000Z.

## Metodología

Se consultó directamente la API de observabilidad de Vercel mediante Vercel CLI 68.1.0. Se pasó el Project ID y un intervalo UTC fijo para todas las consultas. El resultado de rutas cubre 79 valores distintos de `route`; se guardan todas las filas originales y se presenta en el informe el top 50 por CPU.

Esquemas consultados individualmente con `vercel.cmd metrics schema <metric-id>`. Para las métricas de invocación, Vercel confirmó `route` como dimensión. Active CPU admite `sum`; duración, TTFB, memoria y CPU throttle admiten percentiles y agregaciones estadísticas. Function invocation count admite `count` y `unique`; se usó `count` para contar invocaciones.

El error rate se calculó como invocaciones con `httpStatus >= 500` dividido por invocaciones totales por ruta. El resultado fue 0% en las rutas devueltas. Es una tasa de respuestas HTTP 5xx; no representa por sí sola excepciones internas que no hayan producido ese status, ni considera 4xx errores de servidor.

CPU promedio por invocación se calculó como CPU total / invocaciones. Duración promedio y percentiles son tiempo de ejecución de la Function; TTFB se presenta aparte. Active CPU **no** equivale a duración total.

### Consultas y archivos de evidencia

- Métricas por ruta: [metricas-ruta.json](auditoria-fluid-cpu-noviembre-2026/metricas-ruta.json)
- P75/P95 de duración: [duracion-percentiles.json](auditoria-fluid-cpu-noviembre-2026/duracion-percentiles.json)
- Series diarias de CPU e invocaciones: [evolucion-diaria.json](auditoria-fluid-cpu-noviembre-2026/evolucion-diaria.json)
- Llamadas externas por ruta y hostname: [llamadas-externas.json](auditoria-fluid-cpu-noviembre-2026/llamadas-externas.json)
- Top 50 ordenado por Active CPU: [top-50-rutas.json](auditoria-fluid-cpu-noviembre-2026/top-50-rutas.json)
- Notas de ejecución: [notas-ejecucion.md](auditoria-fluid-cpu-noviembre-2026/notas-ejecucion.md)

Las consultas se hicieron con `vercel.cmd metrics --project prj_qne15LLvJNnOtyT2ezIEbgm6DehV --since 2026-11-01T00:00:00Z --until 2026-12-01T00:00:00Z --json --data -`. La consulta consolidada incluyó CPU total, invocaciones, duración promedio, memoria máxima, TTFB P75/P95, CPU throttle promedio y tasa HTTP 5xx. Se consultaron duración P75/P95 por separado. La consulta diaria utilizó granularidad de 86.400 segundos. La consulta de API externas agrupó por `originRoute` y `requestHostname`.

## Las 50 rutas con mayor Active CPU

CPU está ordenado de mayor a menor. P75/P95 en la tabla son **duración de Function**; TTFB P75/P95 va en su propia columna. CPU total y promedio están expresados en milisegundos. La tabla incluye 50 de las 79 rutas del resumen.

| # | Function Route | CPU total | Invocaciones | CPU promedio/invocación | Duración promedio (ms) | Duración P75 / P95 (ms) | TTFB P75 / P95 (ms) | Memoria máxima | CPU throttle promedio | HTTP 5xx |
|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | `/api/turnos/publico/eventos` | 3.055.931 ms (50:56) | 2.579 | 1.184,93 ms | 239.610,5 | 240.063,0 / 240.317,0 | 78,9 / 339,5 | 350 MB | 0,05% | 0,00% |
| 2 | `/api/turnos/eventos` | 2.054.990 ms (34:15) | 4.310 | 476,80 ms | 228.025,7 | 240.039,0 / 240.256,7 | 45,7 / 273,8 | 348 MB | 1,09% | 0,00% |
| 3 | `/api/turnos` | 412.557 ms (6:53) | 16.344 | 25,24 ms | 131,9 | 65,4 / 717,7 | 75,1 / 736,3 | 546 MB | 15,32% | 0,00% |
| 4 | `/api/sgc/pendientes` | 382.265 ms (6:22) | 1.220 | 313,33 ms | 1.132,5 | 1.150,9 / 2.777,0 | 1.150,7 / 2.831,0 | 484 MB | 6,89% | 0,00% |
| 5 | `/api/docfirmar/generar-pdf` | 381.049 ms (6:21) | 316 | 1.205,85 ms | 4.630,5 | 5.914,5 / 11.212,0 | 5.865,0 / 11.231,0 | 519 MB | 9,43% | 0,00% |
| 6 | `/api/registro-consular` | 303.989 ms (5:04) | 1.734 | 175,31 ms | 776,3 | 859,2 / 1.360,8 | 865,7 / 1.364,1 | 538 MB | 10,05% | 0,00% |
| 7 | `/api/detalle-ciudadano` | 212.296 ms (3:32) | 1.274 | 166,64 ms | 3.153,8 | 760,6 / 1.083,6 | 764,1 / 1.080,7 | 523 MB | 10,50% | 0,00% |
| 8 | `/api/tramites-ciudadano` | 176.713 ms (2:57) | 1.305 | 135,41 ms | 892,5 | 928,7 / 1.254,4 | 931,9 / 1.260,1 | 538 MB | 3,13% | 0,00% |
| 9 | `/api/historial-visitas` | 171.628 ms (2:52) | 2.312 | 74,23 ms | 363,4 | 433,4 / 792,0 | 443,2 / 802,9 | 538 MB | 9,65% | 0,00% |
| 10 | `/api/dashboard-admin` | 167.166 ms (2:47) | 417 | 400,88 ms | 2.352,9 | 3.148,1 / 4.412,0 | 3.217,7 / 4.647,0 | 504 MB | 7,44% | 0,00% |
| 11 | `/api/session` | 164.108 ms (2:44) | 3.162 | 51,90 ms | 123,1 | 102,0 / 694,6 | 113,6 / 923,8 | 543 MB | 19,09% | 0,00% |
| 12 | `/api/estadisticas-visitas` | 161.845 ms (2:42) | 1.431 | 113,10 ms | 535,6 | 533,7 / 1.312,9 | 541,7 / 1.353,5 | 538 MB | 7,64% | 0,00% |
| 13 | `/api/pdf-cierre` | 160.170 ms (2:40) | 55 | 2.912,18 ms | 3.339,6 | 3.454,0 / 3.800,0 | 3.456,0 / 3.796,0 | 604 MB | 15,09% | 0,00% |
| 14 | `/api/docfirmar` | 160.063 ms (2:40) | 630 | 254,07 ms | 653,7 | 592,4 / 2.256,0 | 610,5 / 2.130,0 | 474 MB | 12,52% | 0,00% |
| 15 | `/api/caja/compilar-recibos-caja` | 158.880 ms (2:39) | 59 | 2.692,88 ms | 3.675,0 | 4.255,0 / 5.845,0 | 4.231,0 / 5.838,0 | 594 MB | 14,76% | 0,00% |
| 16 | `/api/sgc/vinculadas` | 155.970 ms (2:36) | 806 | 193,51 ms | 768,2 | 749,8 / 2.130,0 | 738,8 / 2.238,0 | 436 MB | 8,00% | 0,00% |
| 17 | `/api/catalogos` | 138.801 ms (2:19) | 1.238 | 112,12 ms | 569,6 | 571,3 / 2.041,6 | 587,6 / 2.152,1 | 506 MB | 8,16% | 0,00% |
| 18 | `/api/validar-documento` | 131.609 ms (2:12) | 673 | 195,56 ms | 1.204,4 | 1.598,2 / 3.039,0 | 1.606,6 / 3.060,0 | 428 MB | 7,82% | 0,00% |
| 19 | `/api/detalle-ciudadano-caja` | 105.521 ms (1:46) | 676 | 156,10 ms | 1.135,9 | 885,0 / 1.694,0 | 891,2 / 1.701,0 | 515 MB | 8,62% | 0,15% |
| 20 | `/api/sgc/estadisticas` | 100.443 ms (1:40) | 806 | 124,62 ms | 848,4 | 874,6 / 1.911,0 | 879,1 / 2.084,0 | 439 MB | 6,02% | 0,00% |
| 21 | `/api/reportes-entregados` | 99.150 ms (1:39) | 895 | 110,78 ms | 391,4 | 465,1 / 879,0 | 469,2 / 880,0 | 472 MB | 15,52% | 0,00% |
| 22 | `/api/resumen-caja` | 98.884 ms (1:39) | 761 | 129,94 ms | 516,8 | 418,0 / 1.991,0 | 432,4 / 1.913,0 | 534 MB | 6,89% | 0,00% |
| 23 | `/api/actuaciones` | 95.986 ms (1:36) | 456 | 210,50 ms | 609,1 | 749,7 / 2.123,0 | 760,6 / 2.343,0 | 437 MB | 10,50% | 0,00% |
| 24 | `/api/pdf-recibo-termico` | 95.596 ms (1:36) | 301 | 317,59 ms | 348,0 | 412,5 / 610,0 | 413,3 / 612,0 | 534 MB | 31,92% | 0,00% |
| 25 | `/api/generar-recibo` | 80.022 ms (1:20) | 310 | 258,13 ms | 3.214,9 | 3.640,3 / 4.920,0 | 3.653,1 / 4.941,0 | 535 MB | 8,99% | 0,00% |
| 26 | `/api/entrega` | 79.293 ms (1:19) | 240 | 330,39 ms | 914,7 | 1.032,0 / 2.024,0 | 1.032,0 / 2.023,0 | 525 MB | 14,34% | 0,00% |
| 27 | `/api/registrar-visita` | 78.960 ms (1:19) | 1.011 | 78,10 ms | 1.376,7 | 1.507,5 / 2.362,0 | 1.522,9 / 2.378,0 | 538 MB | 4,37% | 0,00% |
| 28 | `/api/login` | 72.761 ms (1:13) | 1.100 | 66,15 ms | 549,1 | 458,8 / 1.995,0 | 470,4 / 2.012,5 | 498 MB | 6,43% | 0,00% |
| 29 | `/api/reportes-entregados/anios` | 59.757 ms (1:00) | 600 | 99,59 ms | 278,7 | 459,5 / 774,0 | 462,5 / 755,0 | 431 MB | 18,26% | 0,00% |
| 30 | `/api/reportes-entregados/guardar` | 43.578 ms (0:44) | 297 | 146,73 ms | 2.300,2 | 4.439,3 / 6.484,0 | 4.478,4 / 6.501,0 | 437 MB | 4,22% | 0,00% |
| 31 | `/api/sgc/vincular` | 42.374 ms (0:42) | 319 | 132,83 ms | 1.104,1 | 1.174,1 / 2.067,0 | 1.185,9 / 2.082,0 | 499 MB | 5,12% | 0,00% |
| 32 | `/api/sgc/anios` | 37.814 ms (0:38) | 459 | 82,38 ms | 352,0 | 339,3 / 1.060,0 | 357,4 / 1.082,0 | 431 MB | 9,87% | 0,00% |
| 33 | `/api/seleccionar-caja` | 37.431 ms (0:37) | 2.316 | 16,16 ms | 24,7 | 20,0 / 58,2 | 32,5 / 70,0 | 493 MB | 8,73% | 0,00% |
| 34 | `/api/actualizar-ciudadano` | 34.432 ms (0:34) | 121 | 284,56 ms | 3.254,0 | 1.908,0 / 2.575,0 | 1.917,0 / 2.591,0 | 436 MB | 7,96% | 0,00% |
| 35 | `/api/cron/backup-excel` | 30.260 ms (0:30) | 30 | 1.008,67 ms | 6.597,1 | 6.676,0 / 7.285,0 | 6.778,0 / 7.528,0 | 323 MB | 2,82% | 0,00% |
| 36 | `/atencion` | 25.140 ms (0:25) | 979 | 25,68 ms | 44,3 | 32,8 / 202,0 | 41,9 / 210,0 | 253 MB | 18,29% | 0,00% |
| 37 | `/api/entrega/registrar` | 21.952 ms (0:22) | 220 | 99,78 ms | 641,4 | 672,0 / 1.152,0 | 682,0 / 1.165,0 | 430 MB | 7,09% | 0,00% |
| 38 | `/api/planillas-slae` | 21.163 ms (0:21) | 47 | 450,27 ms | 1.195,7 | 1.358,0 / 1.622,0 | 1.376,0 / 1.638,0 | 465 MB | 15,86% | 0,00% |
| 39 | `/casos` | 20.810 ms (0:21) | 933 | 22,30 ms | 46,1 | 24,8 / 254,0 | 38,5 / 230,0 | 254 MB | 17,63% | 0,00% |
| 40 | `/api/expedienteciudadano` | 20.130 ms (0:20) | 34 | 592,06 ms | 1.903,9 | 2.082,0 / 3.365,0 | 2.097,0 / 3.391,0 | 428 MB | 13,87% | 0,00% |
| 41 | `/api/logout` | 17.660 ms (0:18) | 462 | 38,23 ms | 53,1 | 58,6 / 160,0 | 72,1 / 172,0 | 510 MB | 18,10% | 0,00% |
| 42 | `/api/casos` | 14.705 ms (0:15) | 45 | 326,78 ms | 1.515,4 | 1.788,0 / 2.613,0 | 1.771,0 / 2.547,0 | 388 MB | 8,50% | 0,00% |
| 43 | `/api/caja/editar-ciudadano-caja` | 9.250 ms (0:09) | 46 | 201,09 ms | 1.342,0 | 1.909,0 / 2.561,0 | 1.927,0 / 2.577,0 | 392 MB | 8,25% | 0,00% |
| 44 | `/api/perfil-consular` | 9.240 ms (0:09) | 19 | 486,32 ms | 913,8 | 1.098,0 / 2.277,0 | 1.109,0 / 2.291,0 | 419 MB | 16,40% | 0,00% |
| 45 | `/api/filtros-reportes` | 8.502 ms (0:09) | 82 | 103,68 ms | 602,0 | 597,0 / 1.581,0 | 606,0 / 1.619,0 | 422 MB | 5,00% | 0,00% |
| 46 | `/api/sgc/detalle-ciudadano` | 7.895 ms (0:08) | 49 | 161,12 ms | 822,8 | 907,0 / 1.554,0 | 904,0 / 1.550,0 | 390 MB | 10,76% | 0,00% |
| 47 | `/api/dashboard-reportes` | 7.250 ms (0:07) | 82 | 88,41 ms | 447,7 | 430,0 / 1.277,0 | 439,0 / 1.514,0 | 399 MB | 6,75% | 0,00% |
| 48 | `/api/sellos` | 7.045 ms (0:07) | 101 | 69,75 ms | 338,7 | 343,0 / 668,0 | 352,0 / 671,0 | 443 MB | 6,80% | 0,00% |
| 49 | `/api/reporte-admin` | 6.675 ms (0:07) | 72 | 92,71 ms | 591,7 | 576,0 / 1.405,0 | 584,0 / 1.414,0 | 423 MB | 3,76% | 0,00% |
| 50 | `/api/dashboard-consultas` | 6.640 ms (0:07) | 31 | 214,19 ms | 1.221,7 | 1.611,0 / 2.047,0 | 1.620,0 / 1.936,0 | 424 MB | 5,00% | 0,00% |

## Rankings destacados

### Diez rutas con mayor Active CPU total

| # | Ruta | CPU total | CPU promedio/invocación | Invocaciones | Aporte del total del proyecto |
|---:|---|---:|---:|---:|---:|
| 1 | `/api/turnos/publico/eventos` | 3.055.931 ms (50:56) | 1.184,93 ms | 2.579 | 30,55% |
| 2 | `/api/turnos/eventos` | 2.054.990 ms (34:15) | 476,80 ms | 4.310 | 20,54% |
| 3 | `/api/turnos` | 412.557 ms (6:53) | 25,24 ms | 16.344 | 4,12% |
| 4 | `/api/sgc/pendientes` | 382.265 ms (6:22) | 313,33 ms | 1.220 | 3,82% |
| 5 | `/api/docfirmar/generar-pdf` | 381.049 ms (6:21) | 1.205,85 ms | 316 | 3,81% |
| 6 | `/api/registro-consular` | 303.989 ms (5:04) | 175,31 ms | 1.734 | 3,04% |
| 7 | `/api/detalle-ciudadano` | 212.296 ms (3:32) | 166,64 ms | 1.274 | 2,12% |
| 8 | `/api/tramites-ciudadano` | 176.713 ms (2:57) | 135,41 ms | 1.305 | 1,77% |
| 9 | `/api/historial-visitas` | 171.628 ms (2:52) | 74,23 ms | 2.312 | 1,72% |
| 10 | `/api/dashboard-admin` | 167.166 ms (2:47) | 400,88 ms | 417 | 1,67% |

El top 10 suma **7.318.586 ms**, el **73,2%** del Active CPU medido.

### Diez rutas con mayor CPU promedio por invocación

| # | Ruta | CPU promedio/invocación | Invocaciones | CPU total | Duración promedio |
|---:|---|---:|---:|---:|---:|
| 1 | `/api/pdf-cierre` | 2.912,18 ms | 55 | 160.170 ms | 3.339,6 ms |
| 2 | `/api/caja/compilar-recibos-caja` | 2.692,88 ms | 59 | 158.880 ms | 3.675,0 ms |
| 3 | `/api/docfirmar/generar-pdf` | 1.205,85 ms | 316 | 381.049 ms | 4.630,5 ms |
| 4 | `/api/turnos/publico/eventos` | 1.184,93 ms | 2.579 | 3.055.931 ms | 239.610,5 ms |
| 5 | `/api/cron/backup-excel` | 1.008,67 ms | 30 | 30.260 ms | 6.597,1 ms |
| 6 | `/api/expedienteciudadano` | 592,06 ms | 34 | 20.130 ms | 1.903,9 ms |
| 7 | `/api/perfil-consular` | 486,32 ms | 19 | 9.240 ms | 913,8 ms |
| 8 | `/api/turnos/eventos` | 476,80 ms | 4.310 | 2.054.990 ms | 228.025,7 ms |
| 9 | `/api/reportes-entregados/excel` | 459,00 ms | 10 | 4.590 ms | 696,6 ms |
| 10 | `/api/planillas-slae` | 450,27 ms | 47 | 21.163 ms | 1.195,7 ms |

Los promedios de rutas con pocas invocaciones son sensibles a muestras pequeñas; no deben tratarse como un comportamiento estable sin más período de observación.

### Diez rutas con más invocaciones

| # | Ruta | Invocaciones | CPU total | CPU promedio/invocación |
|---:|---|---:|---:|---:|
| 1 | `/api/turnos` | 16.344 | 412.557 ms | 25,24 ms |
| 2 | `/api/turnos/eventos` | 4.310 | 2.054.990 ms | 476,80 ms |
| 3 | `/api/session` | 3.162 | 164.108 ms | 51,90 ms |
| 4 | `/api/turnos/publico/eventos` | 2.579 | 3.055.931 ms | 1.184,93 ms |
| 5 | `/api/seleccionar-caja` | 2.316 | 37.431 ms | 16,16 ms |
| 6 | `/api/historial-visitas` | 2.312 | 171.628 ms | 74,23 ms |
| 7 | `/api/registro-consular` | 1.734 | 303.989 ms | 175,31 ms |
| 8 | `/api/estadisticas-visitas` | 1.431 | 161.845 ms | 113,10 ms |
| 9 | `/api/tramites-ciudadano` | 1.305 | 176.713 ms | 135,41 ms |
| 10 | `/api/detalle-ciudadano` | 1.274 | 212.296 ms | 166,64 ms |

### Diez rutas con mayor duración promedio

| # | Ruta | Duración promedio | Duración P75 / P95 | Invocaciones | Active CPU |
|---:|---|---:|---:|---:|---:|
| 1 | `/api/turnos/publico/eventos` | 239.610,5 ms | 240.063,0 / 240.317,0 ms | 2.579 | 3.055.931 ms |
| 2 | `/api/turnos/eventos` | 228.025,7 ms | 240.039,0 / 240.256,7 ms | 4.310 | 2.054.990 ms |
| 3 | `/api/cron/backup-excel` | 6.597,1 ms | 6.676,0 / 7.285,0 ms | 30 | 30.260 ms |
| 4 | `/api/docfirmar/generar-pdf` | 4.630,5 ms | 5.914,5 / 11.212,0 ms | 316 | 381.049 ms |
| 5 | `/api/caja/compilar-recibos-caja` | 3.675,0 ms | 4.255,0 / 5.845,0 ms | 59 | 158.880 ms |
| 6 | `/api/eliminar-ciudadano` | 3.479,8 ms | 4.262,0 / 6.943,0 ms | 4 | 1.330 ms |
| 7 | `/api/pdf-cierre` | 3.339,6 ms | 3.454,0 / 3.800,0 ms | 55 | 160.170 ms |
| 8 | `/api/actualizar-ciudadano` | 3.254,0 ms | 1.908,0 / 2.575,0 ms | 121 | 34.432 ms |
| 9 | `/api/generar-recibo` | 3.214,9 ms | 3.640,3 / 4.920,0 ms | 310 | 80.022 ms |
| 10 | `/api/detalle-ciudadano` | 3.153,8 ms | 760,6 / 1.083,6 ms | 1.274 | 212.296 ms |

## Análisis del Turnero

| Ruta | Invocaciones | CPU total | CPU promedio/invocación | Duración promedio | Duración P75 / P95 | Llamadas Redis registradas |
|---|---:|---:|---:|---:|---:|---:|
| `/api/turnos` | 16.344 | 412.557 ms (6:53) | 25,24 ms | 131,9 ms | 65,4 / 717,7 ms | 73.221 |
| `/api/turnos/eventos` | 4.310 | 2.054.990 ms (34:15) | 476,80 ms | 228.025,7 ms | 240.039,0 / 240.256,7 ms | 12.345 |
| `/api/turnos/publico/eventos` | 2.579 | 3.055.931 ms (50:56) | 1.184,93 ms | 239.610,5 ms | 240.063,0 / 240.317,0 ms | 10.654 |

Las rutas `/api/turnos/eventos` y `/api/turnos/publico/eventos` mantienen conexiones durante una duración cercana a cuatro minutos en P75/P95. La inspección del código disponible en el workspace muestra un límite de stream de 240.000 ms en [eventos interno](../../app/api/turnos/eventos/route.ts#L10) y [eventos público](../../app/api/turnos/publico/eventos/route.ts#L12), además de lectura de streams Redis y cierre por cancelación/límite. Esto concuerda con la duración observada. El código del workspace es una inspección del árbol actual; no confirma que sea idéntico a la versión desplegada durante noviembre.

Los conteos de 4.310 y 2.579 invocaciones en el mes no permiten determinar cuántas conexiones fueron reconexiones del mismo cliente frente a clientes distintos o concurrencia. Tampoco prueban trabajo redundante. El Active CPU medio por conexión es mucho menor que el tiempo de conexión: **no hay evidencia para decir que el stream gasta CPU continuamente**. La prioridad es examinar la carga por evento, las lecturas Redis y métricas de conexión/reconexión; no reducir frecuencia de actualización basándose solo en duración.

La ruta `/api/turnos` tiene 16.344 invocaciones, pero ~25,24 ms de CPU por invocación. Su volumen es alto, aunque aporta alrededor de 6 min 53 s de CPU en el mes, frente a los SSE. Las tres rutas juntas suponen 55,2% del total.

## Google Sheets y otras llamadas externas

La dimensión `requestHostname` registró `sheets.googleapis.com` en **52.214 llamadas externas**, con **20.098.913 ms** de duración de solicitudes sumada por Vercel. Esta suma describe duración de solicitudes externas, no CPU y puede acumular tiempo concurrente. La tabla siguiente combina esa telemetría con CPU/las invocaciones de las Function Routes:

| # | Ruta origen | Active CPU | Invocaciones | CPU promedio | Llamadas a Sheets API | Duración externa acumulada |
|---:|---|---:|---:|---:|---:|---:|
| 1 | `/api/turnos` | 412.557 ms (6:53) | 16.344 | 25,24 ms | 5.875 | 1.367.821 ms (22:48) |
| 2 | `/api/tramites-ciudadano` | 176.713 ms (2:57) | 1.305 | 135,41 ms | 5.096 | 1.277.514 ms (21:18) |
| 3 | `/api/registrar-visita` | 78.960 ms (1:19) | 1.011 | 78,10 ms | 4.617 | 1.254.658 ms (20:55) |
| 4 | `/api/sgc/pendientes` | 382.265 ms (6:22) | 1.220 | 313,33 ms | 3.273 | 804.893 ms (13:25) |
| 5 | `/api/generar-recibo` | 80.022 ms (1:20) | 310 | 258,13 ms | 2.851 | 694.273 ms (11:34) |
| 6 | `/api/sgc/estadisticas` | 100.443 ms (1:40) | 806 | 124,62 ms | 2.214 | 538.063 ms (8:58) |
| 7 | `/api/dashboard-admin` | 167.166 ms (2:47) | 417 | 400,88 ms | 2.136 | 696.916 ms (11:37) |
| 8 | `/api/docfirmar/generar-pdf` | 381.049 ms (6:21) | 316 | 1.205,85 ms | 2.083 | 521.547 ms (8:42) |
| 9 | `/api/reportes-entregados` | 99.150 ms (1:39) | 895 | 110,78 ms | 1.882 | 668.076 ms (11:08) |
| 10 | `/api/registro-consular` | 303.989 ms (5:04) | 1.734 | 175,31 ms | 1.612 | 952.400 ms (15:52) |
| 11 | `/api/sgc/vinculadas` | 155.970 ms (2:36) | 806 | 193,51 ms | 1.476 | 385.619 ms (6:26) |
| 12 | `/api/detalle-ciudadano` | 212.296 ms (3:32) | 1.274 | 166,64 ms | 1.286 | 3.743.553 ms (62:24) |

Entre las rutas pedidas, `/api/sgc/pendientes` registra 3.273 llamadas a Sheets para 1.220 invocaciones (aprox. 2,68 llamadas/invocación); el código actual hace tres lecturas de rangos (`Caja!A:S`, `DetalleCaja!A:F`, `GestionConsular!A:K`) en [route.ts](../../app/api/sgc/pendientes/route.ts#L153). `/api/sgc/vinculadas` registra 1.476 llamadas para 806 invocaciones (~1,83 por invocación) y el código actual realiza dos lecturas de rangos ([route.ts](../../app/api/sgc/vinculadas/route.ts#L200)). Los contadores externos no prueban que cada llamada sea exactamente una operación de lectura declarada en el código; sí confirman tráfico al hostname de Sheets.

Otras rutas con gran volumen de llamadas a Sheets incluyen `/api/turnos` (5.875), `/api/tramites-ciudadano` (5.096), `/api/registrar-visita` (4.617), `/api/dashboard-admin` (2.136) y `/api/docfirmar/generar-pdf` (2.083). La consulta observó además 73.221 llamadas a Upstash para `/api/turnos`, 12.345 para `/api/turnos/eventos` y 10.654 para `/api/turnos/publico/eventos`. Los conteos y latencias de proveedores externos son evidencia de actividad de integración, no atribución causal del CPU de la Function.

## Evolución diaria de Active CPU

La serie se agrupa en buckets UTC de un día. La cifra en segundos corresponde a Active CPU sumado en ese bucket, no duración de requests.

| Día UTC | Active CPU (ms) | Active CPU (s) | Invocaciones |
|---|---:|---:|---:|
| 2026-11-01 | 6.280 | 6,3 s | 10 |
| 2026-11-02 | 363.647 | 363,6 s | 871 |
| 2026-11-03 | 545.623 | 545,6 s | 4.328 |
| 2026-11-04 | 616.247 | 616,2 s | 3.398 |
| 2026-11-05 | 448.169 | 448,2 s | 2.608 |
| 2026-11-06 | 424.793 | 424,8 s | 2.121 |
| 2026-11-07 | 3.030 | 3,0 s | 6 |
| 2026-11-08 | 1.800 | 1,8 s | 6 |
| 2026-11-09 | 508.731 | 508,7 s | 2.924 |
| 2026-11-10 | 363.997 | 364,0 s | 2.291 |
| 2026-11-11 | 499.671 | 499,7 s | 2.574 |
| 2026-11-12 | 478.233 | 478,2 s | 2.767 |
| 2026-11-13 | 539.976 | 540,0 s | 3.154 |
| 2026-11-14 | 3.365 | 3,4 s | 32 |
| 2026-11-15 | 7.890 | 7,9 s | 37 |
| 2026-11-16 | 77.939 | 77,9 s | 323 |
| 2026-11-17 | 586.429 | 586,4 s | 3.377 |
| 2026-11-18 | 442.636 | 442,6 s | 1.973 |
| 2026-11-19 | 509.340 | 509,3 s | 2.458 |
| 2026-11-20 | 506.584 | 506,6 s | 2.504 |
| 2026-11-21 | 8.620 | 8,6 s | 16 |
| 2026-11-22 | 1.820 | 1,8 s | 2 |
| 2026-11-23 | 562.525 | 562,5 s | 2.633 |
| 2026-11-24 | 548.940 | 548,9 s | 2.980 |
| 2026-11-25 | 497.481 | 497,5 s | 1.938 |
| 2026-11-26 | 572.573 | 572,6 s | 4.831 |
| 2026-11-27 | 376.772 | 376,8 s | 1.715 |
| 2026-11-28 | 18.180 | 18,2 s | 26 |
| 2026-11-29 | 4.500 | 4,5 s | 6 |
| 2026-11-30 | 478.726 | 478,7 s | 2.606 |

Los días de menor consumo coinciden con fines de semana y el 16 de noviembre presenta actividad parcial comparada con los días laborales. La serie refleja el tráfico observado; no normaliza por número de usuarios ni determina la causa de los cambios diarios.

## Comparación con el objetivo mensual

| Referencia | Active CPU |
|---|---:|
| Consulta de noviembre (suma por ruta) | 10.004.518 ms — 2 h 46 min 44.5 s |
| Objetivo | 12.600.000 ms — 3 h 30 min |
| Margen bajo el objetivo | 2.595.482 ms — 0 h 43 min 15.5 s |
| Porcentaje del objetivo usado | 79,4% |
| Referencia previa aportada por el usuario | aprox. 4 h 50 min |

La suma diaria de la consulta devuelve NaN ms y la suma por ruta 10.004.517,876 ms; la diferencia submilisegundo se debe a agregación/redondeo de salida. Se usa la suma por ruta como total del informe.

La referencia de 4 h 50 min no se volvió a consultar. No se obtuvo con estas consultas una línea de facturación mensual de Fluid Active CPU; por tanto, no se afirma que el total de función medido equivalga al cargo/contador agregado de Vercel. Diferencias posibles incluyen alcance de producto (Function frente a middleware u otros componentes), reglas del agregador de facturación, cobertura/retención de datos y límites del período. Se debe comparar con el Usage/Billing dashboard del mismo equipo y ciclo para reconciliar ambas metodologías.

## Diagnóstico y plan de optimización priorizado

No se modificó ningún código ni configuración. Las recomendaciones son áreas de inspección; el ahorro no se estima porque estas métricas no permiten calcularlo sin una prueba controlada.

1. **Turnero SSE — máxima contribución agregada.** Evidencia: tres rutas aportan 5.523.479 ms de CPU; eventos interno y público suman 5.110.922 ms y sus duraciones P75/P95 están cerca de 4 min, con CPU medio muy inferior. Revisar [SSE interno](../../app/api/turnos/eventos/route.ts) y [SSE público](../../app/api/turnos/publico/eventos/route.ts), comportamiento Redis Pub/Sub/streams, filtrado y serialización por evento, distribución de conexiones y reconexiones. **Riesgo:** cambios al ciclo de conexión/propagación pueden retrasar avisos o dejar clientes sin actualización. Primero medir mensajes y CPU por conexión concurrente; no bajar frecuencia sin evidencia.
2. **Lecturas de Google Sheets en SGC.** `/api/sgc/pendientes`: 382.265 ms CPU, 1.220 invocaciones, 313,33 ms CPU promedio y 3.273 llamadas a Sheets. `/api/sgc/vinculadas`: 155.970 ms, 806 invocaciones, 193,51 ms promedio y 1.476 llamadas. Inspeccionar lecturas de rangos completos, cantidad de filas transferidas, filtrado en memoria y llamadas repetidas; evaluar reducción de columnas/filas o consolidación solo con consistencia funcional verificada. **Riesgo:** consultas incompletas o datos desactualizados si se introduce caché.
3. **Procesamiento de PDF.** `/api/docfirmar/generar-pdf`: 381.049 ms CPU, 316 invocaciones, 1.205,85 ms CPU promedio, 4.630 ms de duración promedio y P95 de 11.212 ms. Revisar [route.ts](../../app/api/docfirmar/generar-pdf/route.ts) en lectura, transformación y firma de PDFs; distinguir tiempo CPU de esperas/llamadas a Sheets o almacenamiento. **Riesgo:** modificar orden/ubicación o bytes del PDF puede invalidar firmas o documentos.
4. **Consultas y dashboard de ciudadanía.** `/api/detalle-ciudadano`: 212.296 ms de CPU, 1.274 invocaciones y 1.286 llamadas a Sheets, con 3.743.553 ms de duración externa acumulada; `/api/tramites-ciudadano`: 176.713 ms, 1.305 invocaciones y 5.096 llamadas externas; `/api/dashboard-admin`: 167.166 ms, 417 invocaciones y 2.136 llamadas. Revisar rangos leídos, columnas solicitadas, filtros en memoria y rutas que consultan más de una hoja. **Riesgo:** paginación o agregación distintas pueden omitir trámites/datos.
5. **Rutas con proporción alta por ejecución.** `/api/pdf-cierre` (2.912 ms/invocación; 55 ejecuciones), `/api/caja/compilar-recibos-caja` (2.693 ms; 59), y `/api/cron/backup-excel` (1.009 ms; 30) presentan CPU promedio alto y muestras acotadas. Perfilar procesamiento/copia de datos antes de priorizar cambios. **Riesgo:** informes, cierres o respaldos incompletos si se altera procesamiento sin pruebas de integridad.

## Limitaciones

- Los resultados son los entregados por Vercel CLI/API de observabilidad para el intervalo indicado; no incluyen un export de facturación para reconciliación.
- El informe de error usa HTTP 5xx. El 0% observado no excluye fallos que no estén registrados como respuesta 5xx ni errores de negocio.
- CPU throttle es la agregación media de la métrica de throttle, en porcentaje; no se interpreta como porcentaje de CPU total consumido.
- La duración acumulada de solicitudes externas a Google Sheets/Redis no debe sumarse como CPU ni como tiempo cronológico del proyecto.
- Conteo de invocaciones de SSE no permite identificar reconexiones de un cliente ni concurrencia. La duración alta no demuestra CPU constante.
- Los archivos fuente fueron leídos como contexto para orientar el diagnóstico, pero el código actual del workspace no demuestra por sí solo el código desplegado en cada día de noviembre.
- El plan Pro se recibió como dato del encargo; no se modificó ni se revalidó.
