import { useMemo, useState } from 'react';

export function useListPage<T>(rows: T[], scope: string, size = 25) {
  const [position, setPosition] = useState({ scope, page: 0 });
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = position.scope === scope ? Math.min(position.page, pages - 1) : 0;
  // Commit a changed filter scope so clearing it cannot restore an old page.
  if (position.scope !== scope || position.page !== page) setPosition({ scope, page });
  const visible = useMemo(() => rows.slice(page * size, (page + 1) * size), [rows, page, size]);
  return { visible, page, pages, total: rows.length, from: rows.length ? page * size + 1 : 0,
    to: Math.min((page + 1) * size, rows.length), change: (next: number) => setPosition({ scope, page: Math.max(0, Math.min(next, pages - 1)) }) };
}

export function ListPagination({ pagination, label }: { pagination: ReturnType<typeof useListPage>; label: string }) {
  if (pagination.pages <= 1) return null;
  const buttonStyle = { padding: '8px 12px', borderRadius: 10, border: '1px solid #d5dfdf', background: '#fff', color: '#133d3b' };
  return <nav aria-label={label} style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', padding: '14px 0' }}>
    <span>{pagination.from}–{pagination.to} de {pagination.total}</span>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <button type="button" style={buttonStyle} disabled={pagination.page === 0} onClick={() => pagination.change(pagination.page - 1)}>Anterior</button>
      <span>Página {pagination.page + 1} de {pagination.pages}</span>
      <button type="button" style={buttonStyle} disabled={pagination.page >= pagination.pages - 1} onClick={() => pagination.change(pagination.page + 1)}>Siguiente</button>
    </div>
  </nav>;
}
