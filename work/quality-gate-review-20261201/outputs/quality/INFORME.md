# Informe de la etapa 1: infraestructura de validación de MATCA

Candidata: C:\Users\Leonardo\Documents\Codex\2026-06-01\quiero-dise-ar-la-arquitectura-y\work\quality-gate-review-20261201

**Infraestructura implementada. Resultado automático: BLOQUEADO. No se publicó ni se modificaron datos reales.**

La ejecución completa terminó con código de salida 1: **93 controles aprobados, 13 fallidos, 0 pendientes y 0 omitidos dentro del manifiesto de 106 controles**. Duración: 419.3 segundos (6.99 minutos). No hubo cambios de código durante las pruebas: true.

Cada control es una suite o herramienta; puede contener múltiples aserciones. No se suman etiquetas ni copias históricas como pruebas adicionales.

## Qué se implementó

- Un solo comando: `npm run verify` desde esta carpeta candidata. Ejecuta autopruebas, lint, tipos cliente/servidor, compilación, permisos locales, regresiones y persistencia/sincronización críticas.
- Manifiesto explícito, resultados por control, logs completos y huellas de aplicación, herramientas y fixtures SQL.
- Bloqueo de informes ajenos, faltantes, incompletos o con código modificado. Un segundo verificador simultáneo se rechaza.
- El ayudante existente de publicación exige evidencia crítica válida antes de enlazar o desplegar. Se comprobó con `--check-only`, sin publicar.
- Se reutilizaron las regresiones y el guard de la auditoría anterior. Se añadieron los escenarios recientes de inicio de visitas. Los SQL copiados son entradas para pruebas locales, no migraciones ejecutadas en Supabase.

## Inventario y clasificación

Se localizaron 8673 archivos de prueba contando copias históricas, con 355 contenidos distintos. La clasificación es estática y admite múltiples etiquetas. No demuestra que cada archivo sea una prueba independiente ni que haya sido ejecutado previamente.

| Categoría de los controles registrados | Controles | Aprobados | Fallidos |
|---|---:|---:|---:|
| Unitarias | 40 | 34 | 6 |
| Integración | 62 | 55 | 7 |
| Sincronización | 19 | 19 | 0 |
| Offline | 19 | 18 | 1 |
| Rutas | 29 | 24 | 5 |
| Producción | 6 | 6 | 0 |
| Ventas | 25 | 20 | 5 |
| Regresión | 101 | 88 | 13 |
| Compilación, tipos y herramientas | 5 | 5 | 0 |

En la copia candidata hay **135 archivos con nombre de prueba no conectados como controles independientes**; algunos son helpers y otros son pruebas históricas. 34 presentan referencias detectadas a otras copias de trabajo. Están inventariados, **no aprobados**. No forman parte del contador de cero omitidos del manifiesto.

Las pruebas adicionales no se activan automáticamente sin revisar sus datos y dependencias; evita ejecutar accidentalmente scripts sobre servicios reales o probar una versión equivocada. La lista completa está en inventory.json y CATALOGO.csv.

## Fallos y evidencia

Los siguientes son fallos de ejecución o aserción observados. Las causas indicadas son diagnósticos del banco de pruebas o hipótesis explícitas; no se atribuyen automáticamente a errores en campo. No se modificaron las pruebas empresariales para hacerlas pasar.

| Control fallido | Hallazgo / revisión necesaria | Evidencia |
|---|---|---|
| test-workflow-durability | El escenario mezcla una jornada con fecha fija de octubre y un inicio con la fecha actual; la regla de jornada anterior lo rechaza. Revisar el reloj de prueba sin debilitar la regla. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-workflow-durability.log) |
| test-reception-view | El simulador no proporciona AbortController, utilizado por el código actual. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-reception-view.log) |
| test-closure-received-load | El simulador no proporciona AbortController para consultar la preparación de liquidación. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-closure-received-load.log) |
| test-fast-start | No se observó el inicio en segundo plano esperado por la aserción. Causa pendiente de diagnóstico; no se confirma un defecto de la app. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-fast-start.log) |
| test-liquidation-money | El simulador no proporciona AbortController para consultar jornadas recuperadas. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-liquidation-money.log) |
| test-paid-visit-completion | La prueba extrae funciones de la pantalla sin proporcionar visitMutationLock, añadido al código actual. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-paid-visit-completion.log) |
| test-operational-monitor | El simulador espera solamente operational_monitor_live; el código actual también consulta route_combination_monitor. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-operational-monitor.log) |
| test-prospector-startup | La prueba extrae el flujo de inicio sin proporcionar withCombinedTrialDates. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-prospector-startup.log) |
| test-changes-only-visit | El escenario utiliza una jornada antigua frente al reloj actual; se activa el bloqueo de jornada anterior. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-changes-only-visit.log) |
| test-prospector-itinerary | La prueba espera la palabra inglesa Permission; el error actual de permisos está en español. No demuestra un permiso concedido incorrectamente. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-prospector-itinerary.log) |
| test-fixed-route-catalog-20261125 | El simulador no admite la dependencia actual de la API de combinaciones. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-fixed-route-catalog-20261125.log) |
| test-fixed-route-selection-20261125 | El simulador no proporciona readCombinationDay. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-fixed-route-selection-20261125.log) |
| test-journey-closure-atomic | La prueba intenta el cierre sin conexión y recibe el bloqueo actual de comprobación con la oficina. Revisar la vigencia del escenario antes de modificar expectativas. | [Log](C:/Users/Leonardo/Documents/Codex/2026-06-01/quiero-dise-ar-la-arquitectura-y/work/quality-gate-review-20261201/outputs/quality/test-journey-closure-atomic.log) |

La primera ejecución diagnóstica se interrumpió para incorporar fixtures SQL que faltaban en la copia. Su informe incompleto se conserva como first-pass-report.json. La segunda ejecución es la completa y es la única usada para el resultado anterior.

## Controles de seguridad y alcance

- TypeScript cliente/servidor, lint y compilación aprobaron. No equivale a que toda MATCA haya sido validada.
- Las 34 comprobaciones recientes de visitas se ejecutaron dentro de sus cinco suites y aprobaron; no equivalen a la cobertura de toda la app.
- Las autopruebas comprobaron rechazo de fallos, omisiones críticas, evidencia faltante, otra candidata y huellas cambiadas. Los probes de error son datos ficticios; nunca se aceptaron como evidencia de una aplicación aprobada.
- Se compararon los 425 archivos de src, api, server y public con la última versión publicada: todos permanecen idénticos.
- No se consultó ni escribió Supabase de producción. Se retiraron credenciales del entorno de pruebas y se bloquearon solicitudes HTTP externas en el proceso Node. Los navegadores de prueba usan interceptores contra acceso externo.
- Este guard es una protección para las suites revisadas, no una sandbox completa contra código malicioso. No se instalaron políticas remotas en Vercel.
- La publicación manual directa desde una CLI distinta o el panel de Vercel no está bloqueada por esta infraestructura local. El bloqueo está conectado al ayudante de publicación gestionado del proyecto.

## Estado final

1. Código que compila: comprobado en esta ejecución.
2. Batería automatizada completa aprobada: **no**, hay 13 controles críticos fallidos.
3. Aplicación verificada durante una jornada real en Android: **pendiente**, no certificada por este comando.

La candidata **no está lista para publicación**. No se continuó con la segunda etapa de estabilización. La siguiente decisión es revisar las incompatibilidades del banco de pruebas y diagnosticar las aserciones pendientes sin modificar reglas de negocio por esta autorización.

## Archivos involucrados

Cambios propios de herramientas en la candidata: package.json; eslint.config.js reutilizado; scripts/verify-candidate.cjs; scripts/quality-core.cjs; scripts/quality-runner.cjs; scripts/quality-manifest.json; scripts/inventory-tests.cjs; scripts/test-source-guard.cjs; scripts/test-quality-gate.cjs; scripts/assert-quality-ready.cjs; docs/QUALITY.md. Se copiaron sin modificar las suites, fixtures y snapshots SQL existentes. Fuera de la candidata, solo se añadió el requisito de calidad a scripts/deploy-reviewed-release.cjs del proyecto principal. Los archivos exactos de la candidata y sus huellas están en report.json.

Comando desde la carpeta principal: `npm --prefix work/quality-gate-review-20261201 run verify`. El informe aparece en outputs/quality de la candidata.