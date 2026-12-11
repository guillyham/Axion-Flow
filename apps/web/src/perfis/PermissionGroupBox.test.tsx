// @vitest-environment happy-dom
// One group of Perfis: a line per permission (its name, its switch and, only while it is on, how
// far it reaches), the (?) that says what it allows, and the group's note. What the editor may not give is there but disabled, with
// the reason.
import { REACHES, type PermissionHolder, type PermissionKey } from '@rr/shared';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, it } from 'vitest';
import i18n from '../i18n/index.js';
import { PERMISSION_GROUPS, permissionKeys, reachText } from './catalogue.js';
import { PermissionGroupBox } from './PermissionGroupBox.js';
import type { ProfileDraft } from './profileDraft.js';
import type { PermissionProfile } from './profiles.js';

let root: Root | undefined;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

const profile = {
  id: 'membro',
  builtInRole: null,
  isLocked: false,
  grants: ['tasks.create', 'tasks.edit', 'tasks.assign'],
  reaches: { 'tasks.edit': 'all', 'tasks.assign': 'own' },
} as unknown as PermissionProfile;
const administrator: PermissionHolder = { isAdministrator: true, permissions: [], reaches: {} };

function show(groupKey: string, editor = administrator) {
  const group = PERMISSION_GROUPS.find((each) => each.key === groupKey)!;
  function Screen() {
    const [draft, setDraft] = useState<ProfileDraft>({});
    return (
      <PermissionGroupBox
        group={group}
        profile={profile}
        draft={draft}
        editor={editor}
        isReadOnly={false}
        onChange={setDraft}
      />
    );
  }
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() => root!.render(<Screen />));
}

const switchNamed = (name: string) =>
  container.querySelector<HTMLButtonElement>(`[role="switch"][aria-label="${name}"]`)!;
const reachOf = (name: string) =>
  container.querySelector<HTMLButtonElement>(`[role="combobox"][aria-label="Alcance de ${name}"]`);
const options = () =>
  [...container.querySelectorAll<HTMLElement>('[role="option"]')].map((option) => ({
    text: option.textContent,
    isDisabled: option.getAttribute('aria-disabled') === 'true',
  }));

it('each line has its name and switch, in the menu’s order and words', () => {
  show('tarefas');
  const names = [...container.querySelectorAll('[role="switch"]')].map((each) =>
    each.getAttribute('aria-label'),
  );
  expect(names).toEqual([
    'Criar tarefas',
    'Editar tarefas',
    'Atribuir tarefas',
    'Excluir tarefas',
    'Reabrir entregues',
    'Mover em quadros dos quais não participa',
    'Mover sem cumprir os requisitos',
  ]);
});

/** What the (?) of a line says, as its button's description. */
const helpOf = (name: string) => {
  const button = container.querySelector(`button[aria-label="Ajuda: ${name}"]`)!;
  return document.getElementById(button.getAttribute('aria-describedby')!)!.textContent;
};

it.each(permissionKeys())('%s: its (?) says what it allows, and what each reach means', (key) => {
  show(PERMISSION_GROUPS.find((group) => group.permissions.includes(key))!.key);
  const help = helpOf(i18n.t(`perfis.permissions.${key}`));

  expect(i18n.exists(`perfis.help.${key}`)).toBe(true);
  expect(help).toContain(i18n.t(`perfis.help.${key}`));
  // In the words of the reach's own menu, so the two can be read together.
  const words = (REACHES[key] ?? []).map((reach) => reachText(i18n.t, key, reach).toLowerCase());
  for (const word of words) expect(help.toLowerCase()).toContain(`“${word}”`);
  expect(help.includes('“')).toBe(words.length > 0);
});

it('the reach shows only while the switch is on, and never on a line without one', () => {
  show('tarefas');
  expect(reachOf('Editar tarefas')!.textContent).toBe('todas');
  expect(reachOf('Excluir tarefas')).toBeNull();
  expect(reachOf('Criar tarefas')).toBeNull();

  act(() => switchNamed('Excluir tarefas').click());
  expect(reachOf('Excluir tarefas')!.textContent).toBe('todas');
  act(() => switchNamed('Excluir tarefas').click());
  expect(reachOf('Excluir tarefas')).toBeNull();
});

it('the reach offers what the permission has, narrowest first, in the line’s own words', () => {
  show('tarefas');
  act(() => reachOf('Editar tarefas')!.click());
  expect(options().map((option) => option.text)).toEqual(['as próprias', 'da equipe', 'todas']);
  act(() => reachOf('Editar tarefas')!.click());
  act(() => reachOf('Atribuir tarefas')!.click());
  expect(options().map((option) => option.text)).toEqual(['só a si', 'sua equipe', 'todos']);
});

it('picking a reach marks the line as changed', () => {
  show('tarefas');
  act(() => reachOf('Editar tarefas')!.click());
  act(() => container.querySelector<HTMLElement>('[role="option"]')!.click());
  expect(reachOf('Editar tarefas')!.textContent).toBe('as próprias');
  expect(container.querySelectorAll('[data-changed]')).toHaveLength(1);
});

it('a switch the editor lacks, and a reach beyond theirs, are disabled with the reason', () => {
  const permissions: PermissionKey[] = ['people.manage_profiles', 'tasks.delete'];
  show('tarefas', { isAdministrator: false, permissions, reaches: { 'tasks.delete': 'own' } });

  const reopen = switchNamed('Reabrir entregues');
  expect(reopen.disabled).toBe(true);
  const reason = document.getElementById(reopen.getAttribute('aria-describedby')!);
  expect(reason!.textContent).toBe('Seu perfil não tem esta permissão.');
  // One that is on can always be turned off.
  expect(switchNamed('Criar tarefas').disabled).toBe(false);

  act(() => switchNamed('Excluir tarefas').click());
  act(() => reachOf('Excluir tarefas')!.click());
  expect(options()).toEqual([
    { text: 'as próprias', isDisabled: false },
    { text: 'da equipealém do seu alcance', isDisabled: true },
    { text: 'todasalém do seu alcance', isDisabled: true },
  ]);
  act(() => container.querySelectorAll<HTMLElement>('[role="option"]')[2]!.click());
  expect(reachOf('Excluir tarefas')!.textContent).toBe('as próprias');
});

it.each([
  ['quadros', 'Quem administra um quadro já começa com "os que administra" nele.'],
  [
    'tempo',
    'Ajustar horas vale só para as próprias horas. As de outras pessoas, só administradores.',
  ],
  [
    'integracoes',
    'Relatórios SQL lê as horas de toda a empresa, qualquer que seja o alcance de Ver horas de outros.',
  ],
  ['tarefas', null],
  ['pessoas', null],
  ['cadastros', null],
])('Quadros, Tempo and Relatórios end with their note, the others with none: %s', (key, note) => {
  show(key);
  const fieldset = container.querySelector('fieldset')!;
  expect(fieldset.querySelector('.perfis-group__note')?.textContent ?? null).toBe(note);
  if (note !== null) expect(fieldset.lastElementChild!.textContent).toBe(note);
});
