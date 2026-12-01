# Notas de ejecución

Auditoría de solo lectura; no hubo cambios de código, configuración ni deployments.

- `vercel.cmd whoami` y `vercel.cmd metrics schema` fallaron inicialmente sin acceso de red (`TypeError: fetch failed`). Se repitieron con acceso de red. `whoami` devolvió `consulvenezbarranquilla`; el esquema completo devolvió 111 métricas.
- Una consulta con `orderBy` como cadena fue rechazada porque la API esperaba un array. Se quitó ese campo, se pidieron hasta 1.000 grupos y se ordenaron las 79 filas localmente por el CPU devuelto por Vercel.
- La consulta diaria con `rowLimit` fue rechazada porque ese límite solo se permite en consultas de resumen. Se quitó `rowLimit` y la serie completa de 30 días se guardó.
- La primera consulta estándar de CPU produjo serie horaria automática y salida extensa. Se consultaron totales por ruta con `--data` sin `bucketSeconds` y la serie diaria con `bucketSeconds: 86400`.

Las consultas corregidas terminaron correctamente. Sus respuestas completas están preservadas en los JSON de esta carpeta.
