// The pending module answers what an empty company has until its backend exists: no sample data.
import { describe, expect, it } from 'vitest';
import { EMPRESA_SECTIONS, empresaSectionPath } from './top-bar.js';

describe('pending top-bar data', () => {
  it('opens the working company sections with the API wiki last', () => {
    expect(empresaSectionPath('projects')).toBe('/projetos');
    expect(empresaSectionPath('tasks')).toBe('/tarefas');
    expect(empresaSectionPath('clients')).toBe('/clientes');
    expect(empresaSectionPath('reports')).toBe('/relatorios');
    expect(empresaSectionPath('apiWiki')).toBe('/empresa/api');
    expect(EMPRESA_SECTIONS.at(-1)).toBe('apiWiki');
    const pending = EMPRESA_SECTIONS.filter(
      (section) => !['projects', 'tasks', 'clients', 'reports', 'apiWiki'].includes(section),
    );
    for (const section of pending) expect(empresaSectionPath(section)).toBeNull();
  });
});
