# Paso 2: revisión de solo lectura y propuesta de ordenamiento

Consulta remota: 2026-12-09T03:18:07.71805+00:00 (8 de diciembre de 2026, Mérida). Proyecto: `kvccjejzoyboeombabhs`. Base de esta rama: `46f308ee2d1ba727942c5b18f08c5c81132cbba5`.

## Resultado y límites

- 73 migraciones remotas coinciden en versión y nombre con los 73 archivos activos propuestos. Ninguna pendiente en este inventario.
- 89 originales conservados: 60 tienen correspondencia en el historial (52 cambian de nombre y 8 ya coincidían), 28 son archivos anteriores al historial registrado y 1 es un borrador sustituido.
- Las 28 antiguas no aparecen en el historial moderno; esto NO demuestra que sus efectos falten en la base. No deben tratarse como migraciones pendientes ni aplicarse de nuevo.
- Se recuperaron 13 SQL que ya estaban registrados en Supabase. Esta rama no instala sus cambios.
- No se ejecutó SQL de escritura, db push, migration repair, reset ni despliegue. No se consultaron ventas, cobros, inventario o datos de clientes: solo catálogos de esquema e historial.
- La comprobación remota demuestra existencia y definiciones, no equivale a una prueba de permisos con todas las identidades reales ni a una jornada en Android.

## Reprogramaciones: decisión pendiente de Wilean

`20261103230432_visit_recovery_requests.sql` NO figura aplicado bajo esa versión. Propuesta: conservarlo fuera de la carpeta ejecutable en `migration-archive/superseded/`, sin reescribir ni ejecutar su SQL. La rama contiene esa propuesta para revisión; no modifica Supabase. Reprogramaciones está registrada mediante `20261207191606_visit_recoveries_combined_compatible.sql`. No se declara cerrado este punto hasta aprobar la propuesta.

## RLS encontrado

| Tabla | Activo | Políticas |
|---|---|---:|
| movements | Sí | 6 |
| products | Sí | 4 |
| roles | Sí | 4 |
| sale_items | Sí | 4 |
| sales | Sí | 5 |
| stores | Sí | 6 |
| user_profiles | Sí | 3 |
| user_roles | Sí | 4 |

## Objetos encontrados

| Objeto | Ubicación |
|---|---|
| Tabla visit_administrative_closures | public |
| Tabla visit_recoveries | public |
| Función apply_warehouse_batch(p_movements jsonb) | public |
| Función prospector_day_stores(route_key uuid, seller_key uuid, work_day date) | sync_private |
| Función recovery_previous_day_stores(route_key uuid, seller_key uuid, work_day date) | sync_private |
| Función save_product_with_inventory(p_product jsonb, p_expected_version timestamp with time zone) | public |

`public.apply_warehouse_batch` bloquea productos con `FOR UPDATE`, valida el movimiento y rechaza con `Insufficient warehouse stock` si `coalesce(p.current_stock,0)+row.delta < 0`. `public.save_product_with_inventory` también existe. No se invocó ninguna de las dos funciones contra datos reales.

## Correspondencia de los 89 originales

| Archivo original | Situación | Ubicación propuesta |
|---|---|---|
| 2026-07-15_add_product_fields.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-15_add_product_fields.sql |
| 2026-07-28_01_consolidate_route_operations.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-28_01_consolidate_route_operations.sql |
| 2026-07-28_02_consolidate_route_receptions_and_closures.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-28_02_consolidate_route_receptions_and_closures.sql |
| 2026-07-28_03_consolidate_profiles_and_avatars.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-28_03_consolidate_profiles_and_avatars.sql |
| 2026-07-28_04_smart_planning_production_and_loads.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-28_04_smart_planning_production_and_loads.sql |
| 2026-07-28_05_archive_routes.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-07-28_05_archive_routes.sql |
| 2026-08-07_01_complete_stores_commercial_fields.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-07_01_complete_stores_commercial_fields.sql |
| 2026-08-08_01_consolidate_products_master_catalog.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-08_01_consolidate_products_master_catalog.sql |
| 2026-08-08_02_prospector_v1_core.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-08_02_prospector_v1_core.sql |
| 2026-08-25_01_multi_operator_partner_v1.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-25_01_multi_operator_partner_v1.sql |
| 2026-08-27_01_stores_multi_operator_ownership.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-27_01_stores_multi_operator_ownership.sql |
| 2026-08-28_01_repair_prospector_v1_schema.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-28_01_repair_prospector_v1_schema.sql |
| 2026-08-31_01_routes_multi_operator_ownership.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_01_routes_multi_operator_ownership.sql |
| 2026-08-31_02_route_assignments_operator_guard.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_02_route_assignments_operator_guard.sql |
| 2026-08-31_03_commercial_store_map_rpc.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_03_commercial_store_map_rpc.sql |
| 2026-08-31_04_store_transfer_requests.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_04_store_transfer_requests.sql |
| 2026-08-31_05_store_transfer_review_rpcs.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_05_store_transfer_review_rpcs.sql |
| 2026-08-31_06_store_transfer_execution_rpc.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_06_store_transfer_execution_rpc.sql |
| 2026-08-31_07_multi_operator_integrity_report_rpc.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_07_multi_operator_integrity_report_rpc.sql |
| 2026-08-31_08_operation_multi_operator_guards.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-08-31_08_operation_multi_operator_guards.sql |
| 2026-09-01_01_fixed_routes_intelligent_fields.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-09-01_01_fixed_routes_intelligent_fields.sql |
| 2026-09-16_01_prospectist_shared_commissions.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-09-16_01_prospectist_shared_commissions.sql |
| 2026-09-16_02_assign_fixed_route_to_user.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-09-16_02_assign_fixed_route_to_user.sql |
| 2026-09-30_01_prospectist_trial_and_route_waitlist.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-09-30_01_prospectist_trial_and_route_waitlist.sql |
| 2026-09-30_02_store_edit_permission_requests.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-09-30_02_store_edit_permission_requests.sql |
| 2026-10-06_01_store_visit_cycle_start.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-10-06_01_store_visit_cycle_start.sql |
| 2026-10-07_01_explicit_seller_journeys.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-10-07_01_explicit_seller_journeys.sql |
| 2026-10-07_02_sale_document_evidence.sql | Anterior al historial; no reaplicar | supabase/migration-archive/legacy/2026-10-07_02_sale_document_evidence.sql |
| 20261010061458_sync_reception_contract.sql | Registrada, con versión local corregida | supabase/migrations/20261010071616_sync_reception_contract.sql |
| 20261010073901_sync_atomic_sale.sql | Registrada, con versión local corregida | supabase/migrations/20261010074550_sync_atomic_sale.sql |
| 20261010081047_sync_operational_contract.sql | Registrada, con versión local corregida | supabase/migrations/20261010140206_sync_operational_contract.sql |
| 20261010082223_sync_atomic_sale_updates.sql | Registrada, con versión local corregida | supabase/migrations/20261010084726_sync_atomic_sale_updates.sql |
| 20261010082229_sync_profile_permissions.sql | Registrada, con versión local corregida | supabase/migrations/20261011051816_sync_profile_permissions.sql |
| 20261010084835_sync_shared_planning.sql | Registrada, con versión local corregida | supabase/migrations/20261010140220_sync_shared_planning.sql |
| 20261010140430_sync_atomic_seller_load.sql | Registrada, con versión local corregida | supabase/migrations/20261011051203_sync_atomic_seller_load.sql |
| 20261010143943_sync_atomic_write_guards.sql | Registrada, con versión local corregida | supabase/migrations/20261011133846_sync_atomic_write_guards.sql |
| 20261010212410_sync_warehouse_offline_completion.sql | Registrada, con versión local corregida | supabase/migrations/20261010212651_sync_warehouse_offline_completion.sql |
| 20261010212618_sync_inventory_precision.sql | Registrada, con versión local corregida | supabase/migrations/20261010212658_sync_inventory_precision.sql |
| 20261010212905_sync_atomic_smart_production.sql | Registrada, con versión local corregida | supabase/migrations/20261011051149_sync_atomic_smart_production.sql |
| 20261010223530_sync_transfer_target_catalog.sql | Registrada, con versión local corregida | supabase/migrations/20261011051155_sync_transfer_target_catalog.sql |
| 20261011052110_sync_warehouse_movement_notes.sql | Registrada, con versión local corregida | supabase/migrations/20261011052214_sync_warehouse_movement_notes.sql |
| 20261011052357_sync_production_demand_projection.sql | Registrada, con versión local corregida | supabase/migrations/20261011052603_sync_production_demand_projection.sql |
| 20261011053109_sync_purchase_amount_precision.sql | Registrada, con versión local corregida | supabase/migrations/20261011053201_sync_purchase_amount_precision.sql |
| 20261012201634_sync_sale_generated_identity.sql | Registrada, con versión local corregida | supabase/migrations/20261012202250_sync_sale_generated_identity.sql |
| 20261012204837_route_liquidation_inventory_return.sql | Registrada, con versión local corregida | supabase/migrations/20261012205812_route_liquidation_inventory_return.sql |
| 20261014231239_liquidation_physical_count_contract.sql | Registrada, con versión local corregida | supabase/migrations/20261014232733_liquidation_physical_count_contract.sql |
| 20261014234913_liquidation_issue_categories.sql | Registrada, con versión local corregida | supabase/migrations/20261015003643_liquidation_issue_categories.sql |
| 20261015001749_liquidation_immutable_confirmation.sql | Registrada, con versión local corregida | supabase/migrations/20261015003749_liquidation_immutable_confirmation.sql |
| 20261015012845_sync_bounded_business_conflicts.sql | Registrada, con versión local corregida | supabase/migrations/20261015013940_sync_bounded_business_conflicts.sql |
| 20261015050212_sync_visit_domain_contract.sql | Registrada, con versión local corregida | supabase/migrations/20261015052256_sync_visit_domain_contract.sql |
| 20261015052910_sync_visit_legacy_attempts_json.sql | Registrada, con versión local corregida | supabase/migrations/20261015053144_sync_visit_legacy_attempts_json.sql |
| 20261015144603_pull_sync_delta.sql | Registrada, con versión local corregida | supabase/migrations/20261015152918_pull_sync_delta.sql |
| 20261015161914_sync_device_health.sql | Registrada, con versión local corregida | supabase/migrations/20261015202505_sync_device_health.sql |
| 20261015222202_operational_monitor_snapshot.sql | Registrada, con versión local corregida | supabase/migrations/20261016030234_operational_monitor_snapshot.sql |
| 20261016031729_field_location_monitoring.sql | Registrada, con versión local corregida | supabase/migrations/20261016035620_field_location_monitoring.sql |
| 20261016165748_journey_completeness_seal.sql | Registrada, con versión local corregida | supabase/migrations/20261016221224_journey_completeness_seal.sql |
| 20261016171955_direct_sale_visit_audit.sql | Registrada, con versión local corregida | supabase/migrations/20261016172336_direct_sale_visit_audit.sql |
| 20261016173212_sync_visit_null_deleted_metadata.sql | Registrada, con versión local corregida | supabase/migrations/20261016173330_sync_visit_null_deleted_metadata.sql |
| 20261017024303_route_daily_orders.sql | Registrada, con versión local corregida | supabase/migrations/20261017031324_route_daily_orders.sql |
| 20261019212621_admin_seller_inventory_adjustment.sql | Registrada, con versión local corregida | supabase/migrations/20261019213120_admin_seller_inventory_adjustment.sql |
| 20261020201208_prospect_trial_review.sql | Registrada, con versión local corregida | supabase/migrations/20261020204446_prospect_trial_review.sql |
| 20261021170742_prospector_day_itinerary.sql | Registrada, con versión local corregida | supabase/migrations/20261021172743_prospector_day_itinerary.sql |
| 20261021175032_monitor_prospector_itinerary.sql | Registrada, con versión local corregida | supabase/migrations/20261021180008_monitor_prospector_itinerary.sql |
| 20261021185426_explicit_route_visit_calendar.sql | Registrada, con versión local corregida | supabase/migrations/20261021193511_explicit_route_visit_calendar.sql |
| 20261022041715_prospectist_weekly_compensation.sql | Registrada, con versión local corregida | supabase/migrations/20261022045451_prospectist_weekly_compensation.sql |
| 20261023190821_production_staff_workspace.sql | Registrada, con versión local corregida | supabase/migrations/20261023195531_production_staff_workspace.sql |
| 20261023203033_team_directory_snapshot.sql | Registrada, con versión local corregida | supabase/migrations/20261023204509_team_directory_snapshot.sql |
| 20261026230723_monitor_active_route.sql | Registrada, con versión local corregida | supabase/migrations/20261027150612_monitor_active_route.sql |
| 20261027202605_road_route_access.sql | Registrada, mismo nombre | supabase/migrations/20261027202605_road_route_access.sql |
| 20261103230432_visit_recovery_requests.sql | No registrada; borrador sustituido | supabase/migration-archive/superseded/20261103230432_visit_recovery_requests.sql |
| 20261104215222_enable_cron_temporary_routes.sql | Registrada, con versión local corregida | supabase/migrations/20261104215524_enable_cron_temporary_routes.sql |
| 20261104220243_mixed_prospector_road_order.sql | Registrada, con versión local corregida | supabase/migrations/20261104222354_mixed_prospector_road_order.sql |
| 20261105151514_canonical_prospect_road_gps.sql | Registrada, con versión local corregida | supabase/migrations/20261105151748_canonical_prospect_road_gps.sql |
| 20261105155126_controlled_additional_journeys.sql | Registrada, con versión local corregida | supabase/migrations/20261105161707_controlled_additional_journeys.sql |
| 20261105162148_additional_journey_visit_replay.sql | Registrada, con versión local corregida | supabase/migrations/20261105162653_additional_journey_visit_replay.sql |
| 20261106203932_statement_permission_initplans.sql | Registrada, con versión local corregida | supabase/migrations/20261106212050_statement_permission_initplans.sql |
| 20261107192950_production_staff_scoped_reads.sql | Registrada, con versión local corregida | supabase/migrations/20261107201301_production_staff_scoped_reads.sql |
| 20261108053243_compensation_period_read_optimization.sql | Registrada, con versión local corregida | supabase/migrations/20261108053716_compensation_period_read_optimization.sql |
| 20261108060506_sync_snapshot_store_locations_once.sql | Registrada, con versión local corregida | supabase/migrations/20261108060805_sync_snapshot_store_locations_once.sql |
| 20261108062017_historical_owner_permission_fast_path.sql | Registrada, con versión local corregida | supabase/migrations/20261108062253_historical_owner_permission_fast_path.sql |
| 20261108145240_sync_repair_receipts.sql | Registrada, con versión local corregida | supabase/migrations/20261108150551_sync_repair_receipts.sql |
| 20261113160458_product_inventory_atomic_save.sql | Registrada, con versión local corregida | supabase/migrations/20261113161407_product_inventory_atomic_save.sql |
| 20261113173756_admin_personal_visit_itinerary.sql | Registrada, mismo nombre | supabase/migrations/20261113173756_admin_personal_visit_itinerary.sql |
| 20261117192341_denue_commercial_workspace.sql | Registrada, mismo nombre | supabase/migrations/20261117192341_denue_commercial_workspace.sql |
| 20261117205537_prospect_store_gps_copy.sql | Registrada, mismo nombre | supabase/migrations/20261117205537_prospect_store_gps_copy.sql |
| 20261118202824_denue_road_origin_alias.sql | Registrada, mismo nombre | supabase/migrations/20261118202824_denue_road_origin_alias.sql |
| 20261207191606_visit_recoveries_combined_compatible.sql | Registrada, mismo nombre | supabase/migrations/20261207191606_visit_recoveries_combined_compatible.sql |
| 20261208052311_visit_lifecycle_review.sql | Registrada, mismo nombre | supabase/migrations/20261208052311_visit_lifecycle_review.sql |
| 20261208145559_visit_lifecycle_sealed_metadata.sql | Registrada, mismo nombre | supabase/migrations/20261208145559_visit_lifecycle_sealed_metadata.sql |

## Las 73 versiones registradas

| Versión | Nombre |
|---|---|
| 20261010071616 | sync_reception_contract |
| 20261010074550 | sync_atomic_sale |
| 20261010084726 | sync_atomic_sale_updates |
| 20261010140206 | sync_operational_contract |
| 20261010140220 | sync_shared_planning |
| 20261010212651 | sync_warehouse_offline_completion |
| 20261010212658 | sync_inventory_precision |
| 20261011051149 | sync_atomic_smart_production |
| 20261011051155 | sync_transfer_target_catalog |
| 20261011051203 | sync_atomic_seller_load |
| 20261011051816 | sync_profile_permissions |
| 20261011052214 | sync_warehouse_movement_notes |
| 20261011052603 | sync_production_demand_projection |
| 20261011053201 | sync_purchase_amount_precision |
| 20261011133846 | sync_atomic_write_guards |
| 20261012202250 | sync_sale_generated_identity |
| 20261012205812 | route_liquidation_inventory_return |
| 20261014232733 | liquidation_physical_count_contract |
| 20261015003643 | liquidation_issue_categories |
| 20261015003749 | liquidation_immutable_confirmation |
| 20261015013940 | sync_bounded_business_conflicts |
| 20261015052256 | sync_visit_domain_contract |
| 20261015053144 | sync_visit_legacy_attempts_json |
| 20261015152918 | pull_sync_delta |
| 20261015202505 | sync_device_health |
| 20261016030234 | operational_monitor_snapshot |
| 20261016035620 | field_location_monitoring |
| 20261016172336 | direct_sale_visit_audit |
| 20261016173330 | sync_visit_null_deleted_metadata |
| 20261016221224 | journey_completeness_seal |
| 20261017031324 | route_daily_orders |
| 20261019213120 | admin_seller_inventory_adjustment |
| 20261020204446 | prospect_trial_review |
| 20261021172743 | prospector_day_itinerary |
| 20261021180008 | monitor_prospector_itinerary |
| 20261021193511 | explicit_route_visit_calendar |
| 20261022045451 | prospectist_weekly_compensation |
| 20261023195531 | production_staff_workspace |
| 20261023204509 | team_directory_snapshot |
| 20261027150612 | monitor_active_route |
| 20261027202605 | road_route_access |
| 20261104215524 | enable_cron_temporary_routes |
| 20261104222354 | mixed_prospector_road_order |
| 20261105151748 | canonical_prospect_road_gps |
| 20261105161707 | controlled_additional_journeys |
| 20261105162653 | additional_journey_visit_replay |
| 20261106212050 | statement_permission_initplans |
| 20261107201301 | production_staff_scoped_reads |
| 20261108053716 | compensation_period_read_optimization |
| 20261108060805 | sync_snapshot_store_locations_once |
| 20261108062253 | historical_owner_permission_fast_path |
| 20261108150551 | sync_repair_receipts |
| 20261113161407 | product_inventory_atomic_save |
| 20261113173756 | admin_personal_visit_itinerary |
| 20261117192341 | denue_commercial_workspace |
| 20261117205537 | prospect_store_gps_copy |
| 20261118202824 | denue_road_origin_alias |
| 20261124194713 | prospect_quincenal_default_preserve_explicit_calendar |
| 20261126182731 | fixed_route_editor_atomic_permanent_assignment |
| 20261126215800 | audit_route_permissions_active_accounts |
| 20261128191716 | audit_journey_closure_without_load |
| 20261130072716 | loads_confirmation_only |
| 20261130195115 | journey_liquidation_connection_compare |
| 20261130202759 | historical_liquidation_reconciliation |
| 20261130211313 | recover_historical_journeys_without_closure |
| 20261201162809 | connected_production_by_snack_extras_audit |
| 20261201162821 | one_day_route_combinations |
| 20261201195257 | authorize_combined_daily_road_routes |
| 20261201195931 | align_combined_prospect_map_coordinates |
| 20261201204604 | unified_prospector_itinerary_process |
| 20261207191606 | visit_recoveries_combined_compatible |
| 20261208052311 | visit_lifecycle_review |
| 20261208145559 | visit_lifecycle_sealed_metadata |

## Evidencia de las 123 comprobaciones anteriores

Esta sección transcribe la ejecución completa anterior del ordenamiento local. No es una ejecución nueva ni se presenta como prueba de la rama actual.

- Run ID: `52e060a1-c839-4927-a246-d54ed39a2d72`.
- Inicio UTC: 2026-12-09T00:35:22.575Z.
- Duración: 424410 ms.
- 123 aprobadas; 0 fallidas, pendientes u omitidas. Fuentes sin cambios durante la ejecución.
- Evidencia local original: `work/migration-history-alignment-20261208/outputs/quality/REPORT.md` y `report.json` (salidas ignoradas por Git). La tabla siguiente conserva los resultados revisables en GitHub.

| Comprobación | Resultado | Duración ms | Archivo o herramienta |
|---|---|---:|---|
| quality-gate-self-test | passed | 3397 | scripts/test-quality-gate.cjs |
| tooling-self-test | passed | 3629 | scripts/test-verification-tooling.cjs |
| migration-history | passed | 324 | scripts/test-migration-history.cjs |
| lint | passed | 7393 | lint |
| client-types | passed | 26908 | client-types |
| server-types | passed | 1218 | server-types |
| build | passed | 13431 | build |
| security-fixture | passed | 3963 | scripts/test-route-permissions.cjs |
| test-sale-item-removal | passed | 3633 | scripts/test-sale-item-removal.cjs |
| test-sync-recovery | passed | 3960 | scripts/test-sync-recovery.cjs |
| test-sync-durability | passed | 1367 | scripts/test-sync-durability.cjs |
| test-inventory-durability | passed | 1177 | scripts/test-inventory-durability.cjs |
| test-workflow-durability | passed | 1736 | scripts/test-workflow-durability.cjs |
| test-sync-faults | passed | 2679 | scripts/test-sync-faults.cjs |
| test-product-patches | passed | 900 | scripts/test-product-patches.cjs |
| test-journey-period | passed | 925 | scripts/test-journey-period.cjs |
| test-inventory-mobile | passed | 677 | scripts/test-inventory-mobile.cjs |
| test-offline-shell | passed | 667 | scripts/test-offline-shell.cjs |
| test-offline-upgrade | passed | 1072 | scripts/test-offline-upgrade.cjs |
| test-sync-transport | passed | 604 | scripts/test-sync-transport.cjs |
| test-shared-refresh | passed | 570 | scripts/test-shared-refresh.cjs |
| test-planning-durability | passed | 1130 | scripts/test-planning-durability.cjs |
| test-reception-durability | passed | 2243 | scripts/test-reception-durability.cjs |
| test-reception-view | passed | 1113 | scripts/test-reception-view.cjs |
| test-route-sync-versions | passed | 2774 | scripts/test-route-sync-versions.cjs |
| test-sync-postgres | passed | 4238 | scripts/test-sync-postgres.cjs |
| test-sale-postgres | passed | 3209 | scripts/test-sale-postgres.cjs |
| test-atomic-sale-sync | passed | 2626 | scripts/test-atomic-sale-sync.cjs |
| test-local-order-recovery | passed | 1208 | scripts/test-local-order-recovery.cjs |
| test-planning-download | passed | 734 | scripts/test-planning-download.cjs |
| test-warehouse-postgres | passed | 3839 | scripts/test-warehouse-postgres.cjs |
| test-warehouse-sync | passed | 2371 | scripts/test-warehouse-sync.cjs |
| test-profile-permissions | passed | 3329 | scripts/test-profile-permissions.cjs |
| test-partner-inventory | passed | 1236 | scripts/test-partner-inventory.cjs |
| test-production-demand | passed | 1341 | scripts/test-production-demand.cjs |
| test-sync-start | passed | 1604 | scripts/test-sync-start.cjs |
| test-liquidation-return | passed | 3473 | scripts/test-liquidation-return.cjs |
| test-route-journal-selection | passed | 592 | scripts/test-route-journal-selection.cjs |
| test-closure-received-load | passed | 1894 | scripts/test-closure-received-load.cjs |
| test-fast-start | passed | 1170 | scripts/test-fast-start.cjs |
| test-liquidation-money | passed | 2277 | scripts/test-liquidation-money.cjs |
| test-current-journey-visit | passed | 660 | scripts/test-current-journey-visit.cjs |
| test-liquidation-draft | passed | 1334 | scripts/test-liquidation-draft.cjs |
| test-server-conflict-contract | passed | 3729 | scripts/test-server-conflict-contract.cjs |
| test-local-recovery | passed | 1577 | scripts/test-local-recovery.cjs |
| test-sale-version-continuity | passed | 1542 | scripts/test-sale-version-continuity.cjs |
| test-local-data-safety | passed | 1108 | scripts/test-local-data-safety.cjs |
| test-paid-visit-completion | passed | 4045 | scripts/test-paid-visit-completion.cjs |
| test-operational-sync-contract | passed | 5192 | scripts/test-operational-sync-contract.cjs |
| test-visit-contract-postgres | passed | 4359 | scripts/test-visit-contract-postgres.cjs |
| test-stage3-review-regressions | passed | 1581 | scripts/test-stage3-review-regressions.cjs |
| test-visit-legacy-attempts-postgres | passed | 3140 | scripts/test-visit-legacy-attempts-postgres.cjs |
| test-incremental-pull | passed | 1083 | scripts/test-incremental-pull.cjs |
| test-sync-snapshot-request | passed | 878 | scripts/test-sync-snapshot-request.cjs |
| test-sync-snapshot-projection | passed | 9522 | scripts/test-sync-snapshot-projection.cjs |
| test-sync-cache-visibility | passed | 2457 | scripts/test-sync-cache-visibility.cjs |
| test-device-health-postgres | passed | 3170 | scripts/test-device-health-postgres.cjs |
| test-device-telemetry | passed | 1118 | scripts/test-device-telemetry.cjs |
| test-operational-monitor | passed | 1006 | scripts/test-operational-monitor.cjs |
| test-field-location | passed | 1237 | scripts/test-field-location.cjs |
| test-sync-coordinator | passed | 1179 | scripts/test-sync-coordinator.cjs |
| test-sync-coordinator-ui | passed | 599 | scripts/test-sync-coordinator-ui.cjs |
| test-pull-sync-delta-postgres | passed | 19526 | scripts/test-pull-sync-delta-postgres.cjs |
| test-sync-response-deadline | passed | 1182 | scripts/test-sync-response-deadline.cjs |
| test-sale-ack-causality | passed | 2173 | scripts/test-sale-ack-causality.cjs |
| test-direct-sale-stock | passed | 1274 | scripts/test-direct-sale-stock.cjs |
| test-journey-manifest | passed | 960 | scripts/test-journey-manifest.cjs |
| test-liquidation-complete-refresh | passed | 1446 | scripts/test-liquidation-complete-refresh.cjs |
| test-route-map-model | passed | 518 | scripts/test-route-map-model.cjs |
| test-prospect-trial | passed | 968 | scripts/test-prospect-trial.cjs |
| test-prospect-trial-db | passed | 3017 | scripts/test-prospect-trial-db.cjs |
| test-route-assignment-preservation | passed | 1124 | scripts/test-route-assignment-preservation.cjs |
| test-daily-route-order-client | passed | 1047 | scripts/test-daily-route-order-client.cjs |
| test-daily-route-order-postgres | passed | 3099 | scripts/test-daily-route-order-postgres.cjs |
| test-withdrawn-route-execution | passed | 3748 | scripts/test-withdrawn-route-execution.cjs |
| test-route-removal | passed | 624 | scripts/test-route-removal.cjs |
| test-admin-inventory-adjustment | passed | 4344 | scripts/test-admin-inventory-adjustment.cjs |
| test-prospector-startup | passed | 851 | scripts/test-prospector-startup.cjs |
| test-route-terminal-refresh | passed | 1158 | scripts/test-route-terminal-refresh.cjs |
| test-extra-prospect-visit | passed | 1287 | scripts/test-extra-prospect-visit.cjs |
| test-changes-only-visit | passed | 2255 | scripts/test-changes-only-visit.cjs |
| test-prospector-itinerary | passed | 1122 | scripts/test-prospector-itinerary.cjs |
| test-prospector-itinerary-postgres | passed | 3179 | scripts/test-prospector-itinerary-postgres.cjs |
| test-monitor-itinerary | passed | 1195 | scripts/test-monitor-itinerary.cjs |
| test-monitor-itinerary-postgres | passed | 2728 | scripts/test-monitor-itinerary-postgres.cjs |
| test-route-visit-calendar | passed | 4262 | scripts/test-route-visit-calendar.cjs |
| test-store-calendar-preservation | passed | 576 | scripts/test-store-calendar-preservation.cjs |
| test-weekly-compensation-postgres | passed | 3406 | scripts/test-weekly-compensation-postgres.cjs |
| test-weekly-compensation-client | passed | 1087 | scripts/test-weekly-compensation-client.cjs |
| test-fixed-route-catalog-20261125 | passed | 803 | scripts/test-fixed-route-catalog-20261125.cjs |
| test-fixed-route-selection-20261125 | passed | 656 | scripts/test-fixed-route-selection-20261125.cjs |
| test-fixed-route-editor-20261125 | passed | 3071 | scripts/test-fixed-route-editor-20261125.cjs |
| test-denue-recovery-contract | passed | 991 | scripts/test-denue-recovery-contract.cjs |
| test-denue-sync-durability | passed | 1906 | scripts/test-denue-sync-durability.cjs |
| test-journey-closure-atomic | passed | 2038 | scripts/test-journey-closure-atomic.cjs |
| test-visible-road-route | passed | 965 | scripts/test-visible-road-route.cjs |
| test-unloaded-closure-postgres | passed | 2793 | scripts/test-unloaded-closure-postgres.cjs |
| test-journey-finish-atomic | passed | 1345 | scripts/test-journey-finish-atomic.cjs |
| test-warehouse-order-boundary | passed | 1200 | scripts/test-warehouse-order-boundary.cjs |
| test-production-staff-client | passed | 523 | scripts/test-production-staff-client.cjs |
| test-production-staff-postgres | passed | 3924 | scripts/test-production-staff-postgres.cjs |
| test-production-scoped-client | passed | 667 | scripts/test-production-scoped-client.cjs |
| visit-start-transaction | passed | 2868 | scripts/test-visit-start-transaction.cjs |
| visit-start-browser | passed | 17080 | scripts/test-visit-start-browser.mjs |
| visit-start-changes | passed | 13258 | scripts/test-visit-start-changes-browser.mjs |
| visit-start-cancel-with-changes | passed | 10797 | scripts/test-visit-start-cancellation-browser.mjs |
| visit-start-cancel-no-changes | passed | 10279 | scripts/test-visit-start-cancellation-browser.mjs |
| recovered-test-journey-liquidation-connection | passed | 1923 | scripts/test-journey-liquidation-connection.cjs |
| recovered-test-combination-client | passed | 843 | scripts/test-combination-client.cjs |
| recovered-test-itinerary-process-client | passed | 655 | scripts/test-itinerary-process-client.cjs |
| recovered-test-connected-production-client | passed | 657 | scripts/test-connected-production-client.cjs |
| recovered-test-delivery-local-guard | passed | 1097 | scripts/test-delivery-local-guard.cjs |
| recovered-test-recovered-routes-with-reprogramming | passed | 1089 | scripts/test-recovered-routes-with-reprogramming.cjs |
| test-visit-recoveries | passed | 932 | scripts/test-visit-recoveries.cjs |
| test-visit-recoveries-api | passed | 1294 | scripts/test-visit-recoveries-api.cjs |
| test-visit-recoveries-db | passed | 3611 | scripts/test-visit-recoveries-db.cjs |
| test-reprogramming-combined-choice | passed | 845 | scripts/test-reprogramming-combined-choice.cjs |
| test-reprogramming-compatible-db | passed | 3716 | scripts/test-reprogramming-compatible-db.cjs |
| route-close-review | passed | 1253 | scripts/test-route-close-review.cjs |
| route-close-review-browser | passed | 21603 | scripts/test-route-close-review-browser.mjs |
| visit-lifecycle-local | passed | 1849 | scripts/test-visit-lifecycle.cjs |
| visit-lifecycle-postgres | passed | 4723 | scripts/test-visit-lifecycle-postgres.cjs |
| visit-lifecycle-browser | passed | 27177 | scripts/test-visit-lifecycle-browser.mjs |

## Pruebas nuevas en esta rama

`npm run build`: aprobado (incluye TypeScript); `npm run test:sync`: 110 aprobadas, 0 fallidas, fuentes sin cambios; `npm run lint`: aprobado. Ejecución local finalizada el 8 de diciembre de 2026, 21:23, Mérida. La compilación emitió un aviso no bloqueante por chunks mayores a 500 kB; no se cambió la app para ocultarlo. Los logs permanecen en `outputs/issue-6/` (ignorados por Git). Revisión independiente del ordenamiento: sin hallazgos críticos o importantes. El test local `test-migration-history.cjs` valida 73 archivos activos, conserva los 89 originales y rechaza ocho alteraciones de prueba. No realiza conexiones alojadas.
