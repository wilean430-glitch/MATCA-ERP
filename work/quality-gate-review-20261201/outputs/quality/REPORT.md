# Quality verification

Candidate: C:\Users\Leonardo\Documents\Codex\2026-06-01\quiero-dise-ar-la-arquitectura-y\work\quality-gate-review-20261201

Automated gate: **failed**. No publication authorized. Device validation: pending.

Elapsed: 419272 ms. Source unchanged: true.

{"passed":93,"failed":13,"pending":0,"omitted":0}

| Check | Result | Milliseconds | File/tool |
|---|---|---:|---|
| quality-gate-self-test | passed | 4012 | scripts/test-quality-gate.cjs |
| tooling-self-test | passed | 4385 | scripts/test-verification-tooling.cjs |
| lint | passed | 9239 | lint |
| client-types | passed | 35360 | client-types |
| server-types | passed | 1515 | server-types |
| build | passed | 13455 | build |
| security-fixture | passed | 4409 | scripts/test-route-permissions.cjs |
| test-sale-item-removal | passed | 5095 | scripts/test-sale-item-removal.cjs |
| test-sync-recovery | passed | 4541 | scripts/test-sync-recovery.cjs |
| test-sync-durability | passed | 1546 | scripts/test-sync-durability.cjs |
| test-inventory-durability | passed | 1483 | scripts/test-inventory-durability.cjs |
| test-workflow-durability | failed | 1791 | scripts/test-workflow-durability.cjs |
| test-sync-faults | passed | 3760 | scripts/test-sync-faults.cjs |
| test-product-patches | passed | 1022 | scripts/test-product-patches.cjs |
| test-journey-period | passed | 1224 | scripts/test-journey-period.cjs |
| test-inventory-mobile | passed | 913 | scripts/test-inventory-mobile.cjs |
| test-offline-shell | passed | 716 | scripts/test-offline-shell.cjs |
| test-offline-upgrade | passed | 1398 | scripts/test-offline-upgrade.cjs |
| test-sync-transport | passed | 835 | scripts/test-sync-transport.cjs |
| test-shared-refresh | passed | 844 | scripts/test-shared-refresh.cjs |
| test-planning-durability | passed | 1439 | scripts/test-planning-durability.cjs |
| test-reception-durability | passed | 2799 | scripts/test-reception-durability.cjs |
| test-reception-view | failed | 1398 | scripts/test-reception-view.cjs |
| test-route-sync-versions | passed | 3731 | scripts/test-route-sync-versions.cjs |
| test-sync-postgres | passed | 5773 | scripts/test-sync-postgres.cjs |
| test-sale-postgres | passed | 3933 | scripts/test-sale-postgres.cjs |
| test-atomic-sale-sync | passed | 2804 | scripts/test-atomic-sale-sync.cjs |
| test-local-order-recovery | passed | 1661 | scripts/test-local-order-recovery.cjs |
| test-planning-download | passed | 1134 | scripts/test-planning-download.cjs |
| test-warehouse-postgres | passed | 3884 | scripts/test-warehouse-postgres.cjs |
| test-warehouse-sync | passed | 2791 | scripts/test-warehouse-sync.cjs |
| test-profile-permissions | passed | 3971 | scripts/test-profile-permissions.cjs |
| test-partner-inventory | passed | 1448 | scripts/test-partner-inventory.cjs |
| test-production-demand | passed | 1366 | scripts/test-production-demand.cjs |
| test-sync-start | passed | 1981 | scripts/test-sync-start.cjs |
| test-liquidation-return | passed | 3845 | scripts/test-liquidation-return.cjs |
| test-route-journal-selection | passed | 942 | scripts/test-route-journal-selection.cjs |
| test-closure-received-load | failed | 1695 | scripts/test-closure-received-load.cjs |
| test-fast-start | failed | 950 | scripts/test-fast-start.cjs |
| test-liquidation-money | failed | 2215 | scripts/test-liquidation-money.cjs |
| test-current-journey-visit | passed | 932 | scripts/test-current-journey-visit.cjs |
| test-liquidation-draft | passed | 1624 | scripts/test-liquidation-draft.cjs |
| test-server-conflict-contract | passed | 3088 | scripts/test-server-conflict-contract.cjs |
| test-local-recovery | passed | 1853 | scripts/test-local-recovery.cjs |
| test-sale-version-continuity | passed | 1869 | scripts/test-sale-version-continuity.cjs |
| test-local-data-safety | passed | 1254 | scripts/test-local-data-safety.cjs |
| test-paid-visit-completion | failed | 3392 | scripts/test-paid-visit-completion.cjs |
| test-operational-sync-contract | passed | 6264 | scripts/test-operational-sync-contract.cjs |
| test-visit-contract-postgres | passed | 4715 | scripts/test-visit-contract-postgres.cjs |
| test-stage3-review-regressions | passed | 1858 | scripts/test-stage3-review-regressions.cjs |
| test-visit-legacy-attempts-postgres | passed | 6240 | scripts/test-visit-legacy-attempts-postgres.cjs |
| test-incremental-pull | passed | 2260 | scripts/test-incremental-pull.cjs |
| test-sync-snapshot-request | passed | 1638 | scripts/test-sync-snapshot-request.cjs |
| test-sync-snapshot-projection | passed | 17714 | scripts/test-sync-snapshot-projection.cjs |
| test-sync-cache-visibility | passed | 4761 | scripts/test-sync-cache-visibility.cjs |
| test-device-health-postgres | passed | 5812 | scripts/test-device-health-postgres.cjs |
| test-device-telemetry | passed | 2057 | scripts/test-device-telemetry.cjs |
| test-operational-monitor | failed | 1995 | scripts/test-operational-monitor.cjs |
| test-field-location | passed | 2135 | scripts/test-field-location.cjs |
| test-sync-coordinator | passed | 2202 | scripts/test-sync-coordinator.cjs |
| test-sync-coordinator-ui | passed | 1231 | scripts/test-sync-coordinator-ui.cjs |
| test-pull-sync-delta-postgres | passed | 28757 | scripts/test-pull-sync-delta-postgres.cjs |
| test-sync-response-deadline | passed | 1478 | scripts/test-sync-response-deadline.cjs |
| test-sale-ack-causality | passed | 1862 | scripts/test-sale-ack-causality.cjs |
| test-direct-sale-stock | passed | 1639 | scripts/test-direct-sale-stock.cjs |
| test-journey-manifest | passed | 1331 | scripts/test-journey-manifest.cjs |
| test-liquidation-complete-refresh | passed | 1708 | scripts/test-liquidation-complete-refresh.cjs |
| test-route-map-model | passed | 789 | scripts/test-route-map-model.cjs |
| test-prospect-trial | passed | 1189 | scripts/test-prospect-trial.cjs |
| test-prospect-trial-db | passed | 3568 | scripts/test-prospect-trial-db.cjs |
| test-route-assignment-preservation | passed | 1341 | scripts/test-route-assignment-preservation.cjs |
| test-daily-route-order-client | passed | 1449 | scripts/test-daily-route-order-client.cjs |
| test-daily-route-order-postgres | passed | 3404 | scripts/test-daily-route-order-postgres.cjs |
| test-withdrawn-route-execution | passed | 5137 | scripts/test-withdrawn-route-execution.cjs |
| test-route-removal | passed | 927 | scripts/test-route-removal.cjs |
| test-admin-inventory-adjustment | passed | 4488 | scripts/test-admin-inventory-adjustment.cjs |
| test-prospector-startup | failed | 814 | scripts/test-prospector-startup.cjs |
| test-route-terminal-refresh | passed | 1400 | scripts/test-route-terminal-refresh.cjs |
| test-extra-prospect-visit | passed | 1530 | scripts/test-extra-prospect-visit.cjs |
| test-changes-only-visit | failed | 2191 | scripts/test-changes-only-visit.cjs |
| test-prospector-itinerary | failed | 1371 | scripts/test-prospector-itinerary.cjs |
| test-prospector-itinerary-postgres | passed | 3579 | scripts/test-prospector-itinerary-postgres.cjs |
| test-monitor-itinerary | passed | 1303 | scripts/test-monitor-itinerary.cjs |
| test-monitor-itinerary-postgres | passed | 3252 | scripts/test-monitor-itinerary-postgres.cjs |
| test-route-visit-calendar | passed | 4291 | scripts/test-route-visit-calendar.cjs |
| test-store-calendar-preservation | passed | 797 | scripts/test-store-calendar-preservation.cjs |
| test-weekly-compensation-postgres | passed | 3402 | scripts/test-weekly-compensation-postgres.cjs |
| test-weekly-compensation-client | passed | 1169 | scripts/test-weekly-compensation-client.cjs |
| test-fixed-route-catalog-20261125 | failed | 817 | scripts/test-fixed-route-catalog-20261125.cjs |
| test-fixed-route-selection-20261125 | failed | 842 | scripts/test-fixed-route-selection-20261125.cjs |
| test-fixed-route-editor-20261125 | passed | 3431 | scripts/test-fixed-route-editor-20261125.cjs |
| test-denue-recovery-contract | passed | 1492 | scripts/test-denue-recovery-contract.cjs |
| test-denue-sync-durability | passed | 2249 | scripts/test-denue-sync-durability.cjs |
| test-journey-closure-atomic | failed | 2181 | scripts/test-journey-closure-atomic.cjs |
| test-visible-road-route | passed | 1219 | scripts/test-visible-road-route.cjs |
| test-unloaded-closure-postgres | passed | 3241 | scripts/test-unloaded-closure-postgres.cjs |
| test-journey-finish-atomic | passed | 1549 | scripts/test-journey-finish-atomic.cjs |
| test-warehouse-order-boundary | passed | 1460 | scripts/test-warehouse-order-boundary.cjs |
| test-production-staff-client | passed | 951 | scripts/test-production-staff-client.cjs |
| test-production-staff-postgres | passed | 3473 | scripts/test-production-staff-postgres.cjs |
| test-production-scoped-client | passed | 884 | scripts/test-production-scoped-client.cjs |
| visit-start-transaction | passed | 2893 | scripts/test-visit-start-transaction.cjs |
| visit-start-browser | passed | 18545 | scripts/test-visit-start-browser.mjs |
| visit-start-changes | passed | 14400 | scripts/test-visit-start-changes-browser.mjs |
| visit-start-cancel-with-changes | passed | 12235 | scripts/test-visit-start-cancellation-browser.mjs |
| visit-start-cancel-no-changes | passed | 11100 | scripts/test-visit-start-cancellation-browser.mjs |

Unregistered inventory entries are not counted as passed; see inventory.json.
