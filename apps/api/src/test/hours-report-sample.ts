// A small Horas por projeto report for the export tests: two clients, two people, one of them
// without Horas Úteis and with Férias. Synthetic names only.
import type { HoursReport } from '@rr/shared';

const HOUR = 3600;

export function sampleHoursReport(): HoursReport {
  return {
    companyName: 'Empresa exemplo',
    timezone: 'America/Sao_Paulo',
    generatedAt: '2026-12-10T12:31:38.000Z',
    from: '2026-11-11',
    to: '2026-12-10',
    filterLabels: ['Todos os quadros', 'Todos os clientes'],
    totalSeconds: 30 * HOUR,
    clients: [
      { id: 'client-a', name: 'Alfa', seconds: 10 * HOUR },
      { id: 'client-b', name: 'Beta', seconds: 20 * HOUR },
    ],
    people: [
      {
        id: 'person-1',
        name: 'Ana Exemplo',
        seconds: 12 * HOUR,
        photoUrl: null,
        usefulSeconds: 40 * HOUR,
        timeOffDays: 0,
        clients: [
          {
            id: 'client-a',
            name: 'Alfa',
            seconds: 2 * HOUR,
            projects: [{ id: 'project-1', name: 'Projeto um', seconds: 2 * HOUR }],
          },
          {
            id: 'client-b',
            name: 'Beta',
            seconds: 10 * HOUR,
            projects: [
              { id: 'project-2', name: 'Projeto dois', seconds: 3 * HOUR },
              { id: 'project-3', name: 'Projeto três', seconds: 7 * HOUR },
            ],
          },
        ],
      },
      {
        id: 'person-2',
        name: 'Bruno Exemplo',
        seconds: 18 * HOUR,
        photoUrl: null,
        usefulSeconds: 0,
        timeOffDays: 3,
        clients: [
          {
            id: 'client-a',
            name: 'Alfa',
            seconds: 8 * HOUR,
            projects: [{ id: 'project-1', name: 'Projeto um', seconds: 8 * HOUR }],
          },
          {
            id: 'client-b',
            name: 'Beta',
            seconds: 10 * HOUR,
            projects: [{ id: 'project-2', name: 'Projeto dois', seconds: 10 * HOUR }],
          },
        ],
      },
    ],
  };
}
