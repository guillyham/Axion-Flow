// What the top bar and the tab strip show that has no backend yet: each open task's timer and the
// Empresa menu's sections but Projetos, Tarefas and Clientes (the board's alerts, the card fields
// and the sprint charts are real now: board/boardAlerts.ts, board/cardFields.ts,
// components/sprintCharts/). The data arrives later from our API, filled by the Runrun.it import;
// connecting a part means replacing its function here, with the same type, and nothing else.
// Until then every function answers what an empty company has: timers stopped. Nothing here is
// sample data, and nothing is written to the database.

/* ---------- The Empresa menu ---------- */

/** The company-wide sections under Empresa; API documentation stays last. */
export const EMPRESA_SECTIONS = [
  'projects',
  'tasks',
  'clients',
  'dashboard',
  'reports',
  'forms',
  'portals',
  'apiWiki',
] as const;
export type EmpresaSection = (typeof EMPRESA_SECTIONS)[number];

/** Where a section's screen is, or `null` while it has none (hidden from the menu). */
export function empresaSectionPath(section: EmpresaSection): string | null {
  if (section === 'projects') return '/projetos';
  if (section === 'tasks') return '/tarefas';
  if (section === 'clients') return '/clientes';
  if (section === 'reports') return '/relatorios';
  if (section === 'apiWiki') return '/empresa/api';
  return null;
}
