import { getDistanceMeters } from '@/lib/gps/distance';

export type CommercialMapStore = {
  store_id: string;
  store_code: string | null;
  store_name: string;
  address: string | null;
  reference: string | null;
  latitude: number | null;
  longitude: number | null;
  owner_operator_id: string;
  owner_operator_code: string;
  owner_operator_name: string;
  owner_operator_type: string;
  is_own_store: boolean;
};

export type StoreDuplicateDraft = {
  code?: string | null;
  name?: string | null;
  commercial_name?: string | null;
  address?: string | null;
  reference?: string | null;
  phone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type StoreDuplicateCandidate = {
  storeId: string;
  code?: string | null;
  name: string;
  address?: string | null;
  reference?: string | null;
  phone?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  ownerOperatorId: string;
  ownerOperatorName: string;
  isOwnStore: boolean;
};

export type StoreDuplicateMatch = {
  storeId: string;
  label: string;
  ownerOperatorId: string;
  ownerOperatorName: string;
  isOwnStore: boolean;
  reason: 'CODE' | 'PHONE' | 'NAME' | 'ADDRESS' | 'GPS';
  detail: string;
  distanceMeters?: number | null;
};

export type StoreDuplicateReview = {
  ownMatches: StoreDuplicateMatch[];
  foreignMatches: StoreDuplicateMatch[];
};

const GPS_DUPLICATE_THRESHOLD_METERS = 120;
const NAME_SIMILARITY_THRESHOLD = 0.72;
const ADDRESS_SIMILARITY_THRESHOLD = 0.7;

export function buildStoreDuplicateReview(input: {
  draft: StoreDuplicateDraft;
  currentOwnerId: string;
  ownStores: StoreDuplicateCandidate[];
  mapStores: CommercialMapStore[];
}): StoreDuplicateReview {
  const draft = normalizeDraft(input.draft);
  const candidates = mergeCandidates(input.ownStores, input.mapStores, input.currentOwnerId);
  const matches = candidates.flatMap((candidate) => buildMatchesForCandidate(draft, candidate));
  const uniqueMatches = deduplicateMatches(matches);

  return {
    ownMatches: uniqueMatches.filter((match) => match.isOwnStore),
    foreignMatches: uniqueMatches.filter((match) => !match.isOwnStore),
  };
}

export function normalizeStoreText(value: unknown) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasStoreDuplicateMatches(review: StoreDuplicateReview) {
  return review.ownMatches.length > 0 || review.foreignMatches.length > 0;
}

function normalizeDraft(draft: StoreDuplicateDraft) {
  const latitude = Number(draft.latitude);
  const longitude = Number(draft.longitude);

  return {
    code: normalizeStoreText(draft.code),
    phone: normalizeStoreText(draft.phone),
    name: normalizeStoreText(draft.commercial_name || draft.name),
    address: normalizeStoreText(draft.address),
    reference: normalizeStoreText(draft.reference),
    latitude: Number.isFinite(latitude) ? latitude : null,
    longitude: Number.isFinite(longitude) ? longitude : null,
  };
}

function mergeCandidates(ownStores: StoreDuplicateCandidate[], mapStores: CommercialMapStore[], currentOwnerId: string) {
  const candidates = new Map<string, StoreDuplicateCandidate>();

  for (const store of mapStores) {
    candidates.set(store.store_id, {
      storeId: store.store_id,
      code: store.store_code,
      name: store.store_name,
      address: store.address,
      reference: store.reference,
      latitude: store.latitude,
      longitude: store.longitude,
      ownerOperatorId: store.owner_operator_id,
      ownerOperatorName: store.owner_operator_name,
      isOwnStore: store.is_own_store || store.owner_operator_id === currentOwnerId,
    });
  }

  for (const store of ownStores) {
    candidates.set(store.storeId, {
      ...store,
      isOwnStore: true,
    });
  }

  return [...candidates.values()];
}

function buildMatchesForCandidate(draft: ReturnType<typeof normalizeDraft>, candidate: StoreDuplicateCandidate) {
  const matches: StoreDuplicateMatch[] = [];
  const candidateCode = normalizeStoreText(candidate.code);
  const candidatePhone = normalizeStoreText(candidate.phone);
  const candidateName = normalizeStoreText(candidate.name);
  const candidateAddress = normalizeStoreText(candidate.address);
  const candidateReference = normalizeStoreText(candidate.reference);
  const label = candidate.name || candidate.code || candidate.storeId;

  if (draft.code && candidateCode && draft.code === candidateCode) {
    matches.push(createMatch(candidate, label, 'CODE', 'Codigo comercial igual.'));
  }

  if (draft.phone && candidatePhone && draft.phone === candidatePhone) {
    matches.push(createMatch(candidate, label, 'PHONE', 'Telefono igual en una tienda propia.'));
  }

  if (draft.name && candidateName && textSimilarity(draft.name, candidateName) >= NAME_SIMILARITY_THRESHOLD) {
    matches.push(createMatch(candidate, label, 'NAME', 'Nombre comercial parecido.'));
  }

  const draftLocationText = [draft.address, draft.reference].filter(Boolean).join(' ');
  const candidateLocationText = [candidateAddress, candidateReference].filter(Boolean).join(' ');
  if (draftLocationText && candidateLocationText && textSimilarity(draftLocationText, candidateLocationText) >= ADDRESS_SIMILARITY_THRESHOLD) {
    matches.push(createMatch(candidate, label, 'ADDRESS', 'Direccion o referencia parecida.'));
  }

  if (draft.latitude !== null && draft.longitude !== null && hasCandidateGps(candidate)) {
    const distanceMeters = getDistanceMeters(
      { latitude: draft.latitude, longitude: draft.longitude },
      { latitude: Number(candidate.latitude), longitude: Number(candidate.longitude) },
    );

    if (distanceMeters <= GPS_DUPLICATE_THRESHOLD_METERS) {
      matches.push(createMatch(candidate, label, 'GPS', 'Ubicacion GPS cercana.', Math.round(distanceMeters)));
    }
  }

  return matches;
}

function createMatch(
  candidate: StoreDuplicateCandidate,
  label: string,
  reason: StoreDuplicateMatch['reason'],
  detail: string,
  distanceMeters: number | null = null,
): StoreDuplicateMatch {
  return {
    storeId: candidate.storeId,
    label,
    ownerOperatorId: candidate.ownerOperatorId,
    ownerOperatorName: candidate.ownerOperatorName,
    isOwnStore: candidate.isOwnStore,
    reason,
    detail,
    distanceMeters,
  };
}

function hasCandidateGps(candidate: StoreDuplicateCandidate) {
  return Number.isFinite(Number(candidate.latitude)) && Number.isFinite(Number(candidate.longitude));
}

function textSimilarity(left: string, right: string) {
  if (!left || !right) return 0;
  if (left === right || left.includes(right) || right.includes(left)) return 1;

  const leftTokens = new Set(left.split(' ').filter((token) => token.length > 2));
  const rightTokens = new Set(right.split(' ').filter((token) => token.length > 2));
  if (leftTokens.size === 0 || rightTokens.size === 0) return 0;

  const intersection = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return intersection / Math.max(leftTokens.size, rightTokens.size);
}

function deduplicateMatches(matches: StoreDuplicateMatch[]) {
  const seen = new Set<string>();
  return matches.filter((match) => {
    const key = `${match.storeId}:${match.reason}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
