import { teamGroups, type TeamPerson, type TeamGroup } from './teamApi';

export function indexTeam(people: TeamPerson[]) {
  const groups = Object.fromEntries(Object.keys(teamGroups).map(group => [group, [] as TeamPerson[]])) as Record<TeamGroup, TeamPerson[]>;
  const byId = new Map<string, TeamPerson>(), search = new Map<string, string>();
  for (const person of people) {
    byId.set(person.user_id, person);
    search.set(person.user_id, `${person.name} ${person.full_name} ${person.email ?? ''}`.toLocaleLowerCase('es'));
    for (const group of Object.keys(teamGroups) as TeamGroup[]) if (person.roles.includes(group)) groups[group].push(person);
  }
  return { groups, byId, search };
}
