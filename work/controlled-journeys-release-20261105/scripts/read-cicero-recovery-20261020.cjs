const fs = require('node:fs');
const { createHash } = require('node:crypto');
function remoteId(table, row) {
  if (row.remote_id) return row.remote_id;
  if (/^[0-9a-f-]{36}$/i.test(row.id)) return row.id;
  const namespace = Buffer.from('6ba7b8109dad11d180b400c04fd430c8', 'hex');
  const bytes = createHash('sha1').update(namespace).update('matca:' + table + ':' + (row.local_id ?? row.id)).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 15) | 80; bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.toString('hex');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}
const lines = fs.readFileSync('backups/cicero-sync-recovery-original-20261020.txt', 'utf8').split(/\r?\n/);
const backup = JSON.parse(lines.filter(line => line.startsWith('{')).at(-1));
const visits = ['88cd5761-9a13-40c9-bf29-9d6c7633dbbf', '72e5bc86-4a62-466e-8bbe-cc014b103fc7', '47827239-3efc-40e2-89df-8bf2fe09a571'];
const sales = visits.map(visit => {
  const row = backup.tables.sales.find(sale => sale.visit_id === visit);
  const aliases = [row.id, row.local_id, row.remote_id];
  return { sale: { ...row, id: remoteId('sales', row) }, items: backup.tables.saleItems.filter(item => aliases.includes(item.sale_id) && !item.deleted_at && !item.superseded_by)
      .map(item => ({ ...item, id: remoteId('sale_items', item), sale_id: remoteId('sales', row) })),
    payments: backup.tables.payments.filter(payment => payment.visit_id === visit && !payment.deleted_at).map(payment => ({ ...payment, id: remoteId('payments', payment) })),
    movements: backup.tables.movements?.filter(movement => movement.visit_id === visit) ?? [],
    queuedMovements: backup.records.filter(record => record.entityName === 'inventory' && record.payload.visit_id === visit).map(record => record.payload),
    visit: backup.tables.visits.find(row => row.id === visit) };
});
const execution = backup.records.find(row => row.id === 382).payload;
const closure = backup.records.find(row => row.id === 467).payload;
const closureItems = backup.records.filter(row => row.entityName === 'route_closure_item' && row.payload.route_closure_id === closure.id).map(row => row.payload);
console.log(JSON.stringify({ checksum: backup.checksum, seller: backup.userId, sales, execution, closure, closureItems }));
