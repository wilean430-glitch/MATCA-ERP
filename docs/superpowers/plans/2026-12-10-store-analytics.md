# Issue9 — cálculos de Tiendas: Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Corregir las siete cuentas de Tiendas y conectarlas al historial existente sin cambiar Reportes, procesos ni datos.
**Architecture:** Mantener funciones puras en storeAnalytics.ts. Leer ventas, visitas, detalles y nombres desde StoresPage, por lotes y páginas, con RLS, alcance de operador y guardas de identidad existentes. Sin refactorización amplia ni nuevos servicios.
**Tech Stack:** React, TypeScript, Supabase cliente existente. Sin dependencias nuevas.
**Spec:** https://github.com/wilean430-glitch/MATCA-ERP/issues/9 y autorización de Wilean en este chat. Base main57a5edfda5483e4b46966b759018560278bda62d; rama fix/corregir-storeanalytics-20261209 en worktree aislado existente reutilizado.

## Archivos antes de editar
- src/pages/storeAnalytics.ts: normalizar compra positiva y vigente, montos/fechas; misma población para total/promedio/clasificación; recencia real; ranking por piezas; ausencia de visita como null.
- src/pages/StoresPage.tsx: consultas por IDs de tiendas permitidas, ventas y visitas por operador; detalles solo de compras vigentes, productos por IDs; una clasificación calculada y un promedio visible. Sin ceros falsos si falla la lectura.
- vercel.json: excluir solo esta rama del despliegue automático.
- Este plan y docs/reviews/issue9/store-analytics-report.md: decisiones y evidencias.
- Pruebas temporales exclusivamente en outputs/issue9: no hay harness existente para este archivo; no se versionarán, conforme al Issue. No se borran archivos del disco.

## Decisiones
- Clasificación por última compra: Excelente hasta14 días, Buena hasta30, Regular hasta60, Baja si anterior o sin fecha válida de compra. Umbrales explícitos de recencia, no de monto;14 respeta el ritmo quincenal ya usado y la advertencia de visita existente. Se informa a Frijol para revisión.
- Total y promedio excluyen devoluciones/ceros/borradores/canceladas/eliminadas/sustituidas. No modificar importes guardados. Montos preferidos total→amount→total_amount→total_price→subtotal;0 es valor válido y nunca cae al campo siguiente.
- averagePurchase permanece como alias compatible de averageTicket; en la ficha solo un promedio por compra.
- Visitas: contrato vigente cerrada/completada/finalizada/closed/completed/cancelada y domain_state FINALIZADA o cierre administrativo. Fecha de llegada/visita real, nunca updated_at administrativo. Días calendario de México;null significa nunca visitada,0 significa hoy.
- Favoritos por piezas positivas de detalles de compras vigentes; catálogo aporta solo el nombre. Sin inventar favoritos si faltan cantidades.
- Lecturas paginadas y lotes100, con RLS y alcance operator_id/seller_operator_id. Sin consultas por cada tarjeta. Si falla historia no presentar vacío como cero.

## Pasos
- [x] Reproducir cada cuenta con datos ficticios en prueba temporal (rojo).
- [x] Corregir función pura y demostrar verde.
- [x] Conectar lectura existente, comprobar datos por tienda, paginación, filtros, cambios de identidad y errores con mock local aislado; sin tocar Supabase.
- [x] Revisión independiente acotada y correcciones justificadas.
- [x] npm run build, npm run test:sync, npm run lint; antes de cada commit/push build y Sync. No saltar hook.
- [ ] Commit(s) por tema, push solo rama, PR para Frijol y reporte en Issue9 con líneas antes/después y CI. No merge ni deploy, no cerrar Issue.

## Límites y parada
Sin .env, secretos, migraciones ni producción. Sin lecturas de clientes reales. Si la conexión requiere refactorización grande o cambio de modelo, detener y reportar. La conexión encontrada usa tablas/consultas existentes y no necesita esos cambios. No prometer recepción de ventas aún no sincronizadas: son datos guardados en servidor. No iniciar pasos7/8.

Ruling de revisión: cancelada/cierre administrativo sin fecha real de llegada/visita no cuenta como visita física. Reproducido primero (1≠0); exigir evidencia de llegada solo en esos caminos, conservando created_at como compatibilidad para cierres normales antiguos.
