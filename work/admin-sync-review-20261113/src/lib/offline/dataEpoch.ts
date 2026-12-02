import { MATCA_DATA_EPOCH, MATCA_DATA_EPOCH_STORAGE_KEY } from '@/config/dataEpoch';

export const DATA_EPOCH_CHANGED_EVENT = 'matca-data-epoch-changed';

export function getStoredDataEpoch() {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem(MATCA_DATA_EPOCH_STORAGE_KEY);
}

export function isCurrentDataEpochConfirmed() {
  return getStoredDataEpoch() === MATCA_DATA_EPOCH;
}

export function deviceRequiresDay1LocalReset() {
  return !isCurrentDataEpochConfirmed();
}

export function confirmCurrentDataEpoch() {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(MATCA_DATA_EPOCH_STORAGE_KEY, MATCA_DATA_EPOCH);
  window.dispatchEvent(new CustomEvent(DATA_EPOCH_CHANGED_EVENT, { detail: { epoch: MATCA_DATA_EPOCH } }));
}
