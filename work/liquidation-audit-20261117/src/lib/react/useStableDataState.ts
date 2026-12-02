import { useCallback, useState, type Dispatch, type SetStateAction } from 'react';

function sameData(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (!previous || !next || typeof previous !== 'object' || typeof next !== 'object') return false;
  if (Array.isArray(previous) || Array.isArray(next)) {
    if (!Array.isArray(previous) || !Array.isArray(next) || previous.length !== next.length) return false;
  } else if (Object.prototype.toString.call(previous) !== '[object Object]'
    || Object.prototype.toString.call(next) !== '[object Object]') return false;
  const left = previous as Record<string, unknown>, right = next as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.prototype.hasOwnProperty.call(right, key) && sameData(left[key], right[key]));
}

// Component-local state, not a cross-account cache. All data fields, ordering,
// permissions and metadata participate; clocks and user inputs use normal state.
export function useStableDataState<T>(initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [data, setData] = useState<T>(initial);
  const update = useCallback<Dispatch<SetStateAction<T>>>((next) => {
    setData(previous => {
      const value = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next;
      return sameData(previous, value) ? previous : value;
    });
  }, []);
  return [data, update];
}
