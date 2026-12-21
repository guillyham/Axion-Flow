// "Ao abrir uma tarefa" (owner decision 2026-12-03): a click on a task always opens it as a tab;
// the person chooses whether to go to that tab or stay where they are while the tab arrives.
// "Salvar descrição automaticamente" (user request 2026-12-03): how often the description editor
// saves by itself. "Botão do meio numa aba" (owner request 2026-12-10): what a middle-button click
// on a task tab does. "Fechar janelas ao clicar fora" (owner request 2026-12-11): whether a click
// outside a modal closes it. "Abrir telas em abas" (owner idea 2026-12-21): every screen the person
// opens also gets a tab on the strip.
import { expect, test } from 'vitest';
import {
  DESCRIPTION_AUTOSAVE_MINUTES,
  MAX_SCREEN_TABS,
  normalisePreferences,
  updatePreferencesBody,
} from './preferences.js';

test('a click on a task goes to its tab until the person chooses to stay', () => {
  expect(normalisePreferences(undefined).openTasksIn).toBe('goToTab');
});

test('a stored choice to stay on the current screen is kept', () => {
  expect(normalisePreferences({ openTasksIn: 'stayHere' }).openTasksIn).toBe('stayHere');
});

test('the former choices (task page, task window) become going to the tab', () => {
  expect(normalisePreferences({ openTasksIn: 'page' }).openTasksIn).toBe('goToTab');
  expect(normalisePreferences({ openTasksIn: 'window' }).openTasksIn).toBe('goToTab');
});

test('a stored value that is no choice falls back to going to the tab', () => {
  expect(normalisePreferences({ openTasksIn: 'popup' }).openTasksIn).toBe('goToTab');
});

test('PATCH /me/preferences takes only the current choices', () => {
  expect(updatePreferencesBody.safeParse({ openTasksIn: 'goToTab' }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ openTasksIn: 'stayHere' }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ openTasksIn: 'page' }).success).toBe(false);
  expect(updatePreferencesBody.safeParse({ openTasksIn: 'window' }).success).toBe(false);
});

test('the description saves by itself every 5 minutes until the person chooses otherwise', () => {
  expect(normalisePreferences(undefined).descriptionAutosaveMinutes).toBe(5);
});

test('a stored autosave choice is kept, including only on Concluir (null)', () => {
  expect(normalisePreferences({ descriptionAutosaveMinutes: 15 }).descriptionAutosaveMinutes).toBe(
    15,
  );
  expect(
    normalisePreferences({ descriptionAutosaveMinutes: null }).descriptionAutosaveMinutes,
  ).toBeNull();
  expect(normalisePreferences({ descriptionAutosaveMinutes: 7 }).descriptionAutosaveMinutes).toBe(
    5,
  );
});

test('PATCH /me/preferences takes one of the offered autosave choices only', () => {
  for (const minutes of DESCRIPTION_AUTOSAVE_MINUTES) {
    expect(updatePreferencesBody.safeParse({ descriptionAutosaveMinutes: minutes }).success).toBe(
      true,
    );
  }
  expect(updatePreferencesBody.safeParse({ descriptionAutosaveMinutes: null }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ descriptionAutosaveMinutes: 0 }).success).toBe(false);
  expect(updatePreferencesBody.safeParse({ descriptionAutosaveMinutes: 7 }).success).toBe(false);
});

test('a middle-button click on a task tab closes it until the person chooses otherwise', () => {
  expect(normalisePreferences(undefined).tabMiddleClick).toBe('closeTab');
  expect(normalisePreferences({ tabMiddleClick: 'openInBrowserTab' }).tabMiddleClick).toBe(
    'openInBrowserTab',
  );
  expect(normalisePreferences({ tabMiddleClick: 'nothing' }).tabMiddleClick).toBe('closeTab');
});

test('PATCH /me/preferences takes one of the middle-click choices only', () => {
  expect(updatePreferencesBody.safeParse({ tabMiddleClick: 'closeTab' }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ tabMiddleClick: 'openInBrowserTab' }).success).toBe(
    true,
  );
  expect(updatePreferencesBody.safeParse({ tabMiddleClick: 'nothing' }).success).toBe(false);
});

test('a click outside a modal does nothing until the person turns closing on', () => {
  expect(normalisePreferences(undefined).closeModalsOnOutsideClick).toBe(false);
  expect(normalisePreferences({ theme: 'light' }).closeModalsOnOutsideClick).toBe(false);
  expect(normalisePreferences({ closeModalsOnOutsideClick: true }).closeModalsOnOutsideClick).toBe(
    true,
  );
  expect(normalisePreferences({ closeModalsOnOutsideClick: 'sim' }).closeModalsOnOutsideClick).toBe(
    false,
  );
});

test('PATCH /me/preferences takes closing on an outside click as on or off only', () => {
  expect(updatePreferencesBody.safeParse({ closeModalsOnOutsideClick: true }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ closeModalsOnOutsideClick: false }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ closeModalsOnOutsideClick: 'sim' }).success).toBe(false);
});

test('screens open no tab until the person turns screen tabs on', () => {
  expect(normalisePreferences(undefined).openScreensInTabs).toBe(false);
  expect(normalisePreferences(undefined).screenTabs).toEqual([]);
  expect(normalisePreferences({ openScreensInTabs: true }).openScreensInTabs).toBe(true);
  expect(normalisePreferences({ openScreensInTabs: 'sim' }).openScreensInTabs).toBe(false);
});

test('stored screen tabs lose repeats and keep at most their maximum', () => {
  const stored = { screenTabs: ['/equipes', '/equipes', '/projetos'] };
  expect(normalisePreferences(stored).screenTabs).toEqual(['/equipes', '/projetos']);
  const many = Array.from({ length: MAX_SCREEN_TABS + 1 }, (_, i) => `/projetos/${i}`);
  expect(normalisePreferences({ screenTabs: many }).screenTabs).toEqual(many.slice(0, 30));
  expect(normalisePreferences({ screenTabs: 'equipes' }).screenTabs).toEqual([]);
});

test('PATCH /me/preferences takes screen tabs as addresses within the app only', () => {
  expect(updatePreferencesBody.safeParse({ openScreensInTabs: true }).success).toBe(true);
  expect(updatePreferencesBody.safeParse({ screenTabs: ['/equipes', '/pessoas/a1'] }).success).toBe(
    true,
  );
  expect(updatePreferencesBody.safeParse({ screenTabs: ['equipes'] }).success).toBe(false);
  expect(updatePreferencesBody.safeParse({ screenTabs: ['/projetos?x=1'] }).success).toBe(false);
  expect(updatePreferencesBody.safeParse({ screenTabs: [`/${'a'.repeat(200)}`] }).success).toBe(
    false,
  );
  const tooMany = Array.from({ length: 31 }, (_, i) => `/projetos/${i}`);
  expect(updatePreferencesBody.safeParse({ screenTabs: tooMany }).success).toBe(false);
});
