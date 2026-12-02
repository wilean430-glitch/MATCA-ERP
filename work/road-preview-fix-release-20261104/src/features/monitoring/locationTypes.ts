export type FieldLocation = {
  user_id: string; device_id: string; sequence: number;
  state: 'active' | 'paused' | 'denied' | 'unavailable';
  latitude: number | null; longitude: number | null; accuracy_m: number | null;
  located_at: string | null; received_at: string;
};

export function describeLocation(row: FieldLocation | undefined, serverNow: string, elapsedMs = 0) {
  if (!row) return { label: 'Sin ubicacion', fresh: false, tone: 'muted' };
  if (row.state !== 'active') return { label: row.state === 'denied' ? 'Permiso GPS denegado' : row.state === 'paused' ? 'Ubicacion pausada' : 'GPS no disponible', fresh: false, tone: 'muted' };
  const age = Date.parse(serverNow) - Date.parse(row.located_at ?? '') + Math.max(0, elapsedMs);
  const fresh = Number.isFinite(age) && age >= -5000 && age <= 90000;
  return { label: !fresh ? 'Ubicacion atrasada' : (row.accuracy_m ?? Infinity) > 100 ? 'Ubicacion aproximada' : 'Ubicacion reciente', fresh, tone: fresh ? 'ready' : 'warning' };
}

export function latestLocation(rows: FieldLocation[], userId: string) {
  return rows.filter(row => row.user_id === userId).sort((a, b) => Date.parse(b.received_at) - Date.parse(a.received_at))[0];
}
