// Client totals and each person's client/project breakdown share exactly the same filtered records.
import type { HoursReport } from '@rr/shared';
import type { HoursReportData } from './hours-data.js';
import { usefulSeconds } from './useful-hours.js';

export function hoursReport(data: HoursReportData): HoursReport {
  const clients = new Map<string, HoursReport['clients'][number]>();
  const people = new Map<string, HoursReport['people'][number]>();
  for (const row of data.rows) {
    const clientId = row.clientId ?? '';
    const clientName = row.client ?? 'Sem cliente';
    let client = clients.get(clientId);
    if (!client) {
      client = { id: clientId, name: clientName, seconds: 0 };
      clients.set(clientId, client);
    }
    client.seconds += row.seconds;
    let person = people.get(row.userId);
    if (!person) {
      person = {
        id: row.userId,
        name: row.user,
        seconds: 0,
        photoUrl: row.avatar ? `/api/v1/users/${row.userId}/photo` : null,
        usefulSeconds: usefulSeconds(
          data.filters.from,
          data.filters.to,
          data.company.timezone,
          data.now,
          data.schedules.filter((s) => s.userId === row.userId),
          data.timeOff.filter((s) => s.userId === row.userId),
          data.holidays.filter((s) => s.userId === null || s.userId === row.userId),
        ),
        clients: [],
      };
      people.set(row.userId, person);
    }
    person.seconds += row.seconds;
    let personClient = person.clients.find((item) => item.id === clientId);
    if (!personClient) {
      personClient = { id: clientId, name: clientName, seconds: 0, projects: [] };
      person.clients.push(personClient);
    }
    personClient.seconds += row.seconds;
    const projectId = row.projectId ?? '';
    let project = personClient.projects.find((item) => item.id === projectId);
    if (!project) {
      project = { id: projectId, name: row.project ?? 'Sem projeto', seconds: 0 };
      personClient.projects.push(project);
    }
    project.seconds += row.seconds;
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, 'pt-BR');
  const sortedPeople = [...people.values()].sort(byName);
  for (const person of sortedPeople) {
    person.clients.sort(byName);
    for (const client of person.clients) client.projects.sort(byName);
  }
  return {
    companyName: data.company.name,
    timezone: data.company.timezone,
    generatedAt: data.now.toISOString(),
    from: data.filters.from,
    to: data.filters.to,
    filterLabels: data.filters.boardId ? data.filterLabels : data.filterLabels.slice(1),
    totalSeconds: data.rows.reduce((sum, row) => sum + row.seconds, 0),
    clients: [...clients.values()].sort(byName),
    people: sortedPeople,
  };
}
