// Display positions belong to the eligible list, never to historical row numbers.
export function numberRouteStops<T extends { sequence?: number | null }>(stops: T[]): T[] {
  return stops.map((stop, index) => ({ ...stop, sequence: index + 1 }));
}
