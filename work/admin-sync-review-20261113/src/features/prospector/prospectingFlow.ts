import { getDistanceMeters } from '@/lib/gps/distance';

export type ProspectDuplicateMatch = {
  reason: string;
  label: string;
  distanceMeters?: number | null;
};

export function normalizeProspectText(value: unknown) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9áéíóúüñ\s]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildProspectDuplicateMatches(input: {
  prospect: Record<string, unknown>;
  prospects: Record<string, unknown>[];
  stores: Record<string, unknown>[];
}) {
  const matches: ProspectDuplicateMatch[] = [];
  const phone = normalizeProspectText(input.prospect.phone);
  const name = normalizeProspectText(input.prospect.commercial_name ?? input.prospect.name);
  const address = normalizeProspectText(input.prospect.address);
  const latitude = Number(input.prospect.latitude);
  const longitude = Number(input.prospect.longitude);
  const hasGps = Number.isFinite(latitude) && Number.isFinite(longitude);

  for (const prospect of input.prospects) {
    if (input.prospect.id && String(prospect.id ?? prospect.local_id) === String(input.prospect.id)) continue;

    const prospectPhone = normalizeProspectText(prospect.phone);
    if (phone && prospectPhone && phone === prospectPhone) {
      matches.push({ reason: 'PHONE', label: String(prospect.commercial_name ?? prospect.name ?? prospectPhone) });
      continue;
    }

    const prospectName = normalizeProspectText(prospect.commercial_name ?? prospect.name);
    if (name && prospectName && (prospectName.includes(name) || name.includes(prospectName))) {
      matches.push({ reason: 'NAME', label: String(prospect.commercial_name ?? prospect.name ?? prospectName) });
      continue;
    }

    const prospectAddress = normalizeProspectText(prospect.address);
    if (address && prospectAddress && (prospectAddress.includes(address) || address.includes(prospectAddress))) {
      matches.push({ reason: 'ADDRESS', label: String(prospect.commercial_name ?? prospect.name ?? prospectAddress) });
    }
  }

  if (hasGps) {
    for (const store of input.stores) {
      const storeLocations = Array.isArray(store.store_locations) ? store.store_locations : [];
      const storeName = String(store.commercial_name ?? store.name ?? store.code ?? store.id);

      for (const location of storeLocations) {
        const storeLatitude = Number(location.latitude);
        const storeLongitude = Number(location.longitude);
        if (!Number.isFinite(storeLatitude) || !Number.isFinite(storeLongitude)) continue;

        const distanceMeters = getDistanceMeters(
          { latitude, longitude },
          { latitude: storeLatitude, longitude: storeLongitude },
        );

        if (distanceMeters <= 120) {
          matches.push({ reason: 'GPS', label: storeName, distanceMeters });
          break;
        }
      }
    }
  }

  return deduplicateMatches(matches);
}

function deduplicateMatches(matches: ProspectDuplicateMatch[]) {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = `${match.reason}:${match.label}:${match.distanceMeters ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function addDaysIso(baseIso: string, days: number) {
  const date = new Date(baseIso);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}
