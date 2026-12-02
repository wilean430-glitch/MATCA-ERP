import type { RouteMapStop } from './routeMapModel';

// Display numbers belong to the filtered list, never to the saved route sequence.
export function routeWeekPresentation(stops: RouteMapStop[]) {
  return {
    due: stops.filter(stop => stop.dueToday !== false).map((stop, index) => ({ ...stop, number: index + 1 })),
    other: stops.filter(stop => stop.dueToday === false),
  };
}
