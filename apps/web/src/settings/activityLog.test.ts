// How Configurações › Log de atividades writes a row: the Data in the company's time zone, as
// Runrun.it did (`DD/MM/YYYY HH:mm`), who did it, the Descrição in pt-BR, and the "x–y de N".
import { activityLogActions } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { actorText, descriptionText, logDateText, pageRange } from './activityLog.js';

const t = i18n.t.bind(i18n);

describe('logDateText', () => {
  test('writes the moment in the company time zone, DD/MM/YYYY HH:mm', () => {
    expect(logDateText('2026-12-10T02:30:00.000Z', 'America/Sao_Paulo')).toBe('09/12/2026 23:30');
    expect(logDateText('2026-12-10T02:30:00.000Z', 'UTC')).toBe('10/12/2026 02:30');
  });
});

describe('descriptionText', () => {
  test('puts the names into the sentence', () => {
    const description = {
      key: 'stageCreated',
      values: { stage: 'Aguardando Estimativa', board: 'Especificação' },
    };

    expect(descriptionText(description, t)).toBe(
      'Criou a etapa "Aguardando Estimativa" no quadro "Especificação"',
    );
  });

  test('a lost name says so in words', () => {
    const description = { key: 'boardTeamAdded', values: { board: 'Produto', team: null } };

    expect(descriptionText(description, t)).toBe(
      'Abriu o quadro "Produto" para a equipe "(sem nome)"',
    );
  });
});

describe('actorText', () => {
  test('a person or integration by name, our own code as Sistema', () => {
    expect(actorText({ kind: 'person', name: 'Ana Souza' }, t)).toBe('Ana Souza');
    expect(actorText({ kind: 'integration', name: 'ERP' }, t)).toBe('ERP');
    expect(actorText({ kind: 'system', name: null }, t)).toBe('Sistema');
    expect(actorText({ kind: 'person', name: null }, t)).toBe('(sem nome)');
  });
});

describe('pageRange', () => {
  test('says which rows of how many the page shows', () => {
    expect(pageRange({ page: 1, pageSize: 25, total: 1778 })).toEqual({
      from: 1,
      to: 25,
      total: 1778,
    });
    expect(pageRange({ page: 72, pageSize: 25, total: 1778 })).toEqual({
      from: 1776,
      to: 1778,
      total: 1778,
    });
    expect(pageRange({ page: 1, pageSize: 25, total: 0 })).toEqual({ from: 0, to: 0, total: 0 });
  });
});

test('every Ação has a name on the screen', () => {
  for (const action of activityLogActions) {
    expect(i18n.exists(`activityLog.actions.${action}`), action).toBe(true);
  }
});
