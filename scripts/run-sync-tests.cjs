const { spawnSync } = require('node:child_process');
const suites = ['test-sale-item-removal.cjs', 'test-sync-recovery.cjs', 'test-sync-durability.cjs', 'test-inventory-durability.cjs', 'test-workflow-durability.cjs', 'test-sync-faults.cjs',
  'test-product-patches.cjs', 'test-journey-period.cjs', 'test-inventory-mobile.cjs', 'test-offline-shell.cjs',
  'test-offline-upgrade.cjs', 'test-sync-transport.cjs', 'test-shared-refresh.cjs', 'test-planning-durability.cjs',
  'test-reception-durability.cjs', 'test-reception-view.cjs', 'test-route-sync-versions.cjs', 'test-sync-postgres.cjs',
  'test-sale-postgres.cjs', 'test-atomic-sale-sync.cjs', 'test-local-order-recovery.cjs', 'test-planning-download.cjs',
  'test-warehouse-postgres.cjs','test-warehouse-sync.cjs','test-profile-permissions.cjs','test-partner-inventory.cjs','test-production-demand.cjs','test-sync-start.cjs','test-liquidation-return.cjs','test-route-journal-selection.cjs','test-closure-received-load.cjs','test-fast-start.cjs'];
suites.push('test-liquidation-money.cjs');
suites.push('test-current-journey-visit.cjs');
suites.push('test-liquidation-draft.cjs');
suites.push('test-server-conflict-contract.cjs');
suites.push('test-local-recovery.cjs', 'test-sale-version-continuity.cjs');
suites.push('test-local-data-safety.cjs');
suites.push('test-paid-visit-completion.cjs');
suites.push('test-operational-sync-contract.cjs');
suites.push('test-visit-contract-postgres.cjs');
suites.push('test-stage3-review-regressions.cjs');
suites.push('test-visit-legacy-attempts-postgres.cjs');
suites.push('test-incremental-pull.cjs');
suites.push('test-sync-snapshot-request.cjs');
suites.push('test-sync-snapshot-projection.cjs');
suites.push('test-sync-cache-visibility.cjs');
suites.push('test-device-health-postgres.cjs');
suites.push('test-device-telemetry.cjs');
suites.push('test-operational-monitor.cjs');
suites.push('test-field-location.cjs');
suites.push('test-sync-coordinator.cjs');
suites.push('test-sync-coordinator-ui.cjs');
suites.push('test-pull-sync-delta-postgres.cjs');
suites.push('test-sync-response-deadline.cjs');
suites.push('test-sale-ack-causality.cjs');
suites.push('test-direct-sale-stock.cjs');
suites.push('test-journey-manifest.cjs');
suites.push('test-liquidation-complete-refresh.cjs');
suites.push('test-route-map-model.cjs');
suites.push('test-prospect-trial.cjs', 'test-prospect-trial-db.cjs');
suites.push('test-route-assignment-preservation.cjs');
suites.push('test-daily-route-order-client.cjs');
suites.push('test-daily-route-order-postgres.cjs');
suites.push('test-withdrawn-route-execution.cjs');
suites.push('test-route-removal.cjs');
suites.push('test-admin-inventory-adjustment.cjs');
suites.push('test-prospector-startup.cjs');
suites.push('test-route-terminal-refresh.cjs');
suites.push('test-extra-prospect-visit.cjs');
suites.push('test-changes-only-visit.cjs');
suites.push('test-prospector-itinerary.cjs', 'test-prospector-itinerary-postgres.cjs');
suites.push('test-monitor-itinerary.cjs', 'test-monitor-itinerary-postgres.cjs');
suites.push('test-route-visit-calendar.cjs');
suites.push('test-store-calendar-preservation.cjs');
suites.push('test-weekly-compensation-postgres.cjs','test-weekly-compensation-client.cjs');
for (const suite of suites) {
  const result = spawnSync(process.execPath, ['--require', 'fake-indexeddb/auto', 'scripts/' + suite], { stdio: 'inherit', shell: false });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log(`PASS: ${suites.length} sync/offline regression suites. No production mutations performed.`);
