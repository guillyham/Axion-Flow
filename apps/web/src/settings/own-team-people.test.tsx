// @vitest-environment happy-dom
// Someone whose permissions reach "a sua equipe" does not choose who is in it (owner, 2026-12-10):
// Equipes and the person editors do not offer adding people to their own teams, and say why. The
// server says which teams those are (`addingPeopleWidensOwnReach`) and refuses it anyway.
import type { TeamResponse, UserResponse } from '@rr/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import '../i18n/index.js';
import { PersonTeams } from './PersonFields.js';
import { TeamMembers } from './TeamMembers.js';

const OWN_TEAM_SENTENCE = 'só um Administrador pode colocar pessoas';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const show = (screen: ReactNode) =>
  act(async () =>
    root.render(<QueryClientProvider client={new QueryClient()}>{screen}</QueryClientProvider>),
  );

const person = (id: string, name: string) => ({ id, name, isActive: true }) as UserResponse;
const users = [person('eu', 'Eu'), person('ana', 'Ana'), person('bia', 'Bia')];
const team = (id: string, memberIds: string[], addingPeopleWidensOwnReach: boolean) =>
  ({
    id,
    name: id,
    isArchived: false,
    isLocked: false,
    members: memberIds.map((userId) => ({ userId, isManager: false })),
    addingPeopleWidensOwnReach,
  }) as TeamResponse;
const optionsOf = (label: string) =>
  [...container.querySelectorAll(`[role="listbox"][aria-label="${label}"] [role="option"]`)].map(
    (option) => option.textContent,
  );
const button = (label: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

test('Equipes: one’s own team offers nobody to add and says why; taking people off stays', async () => {
  await show(<TeamMembers team={team('Produto', ['eu', 'ana'], true)} users={users} />);

  expect(optionsOf('Fora da equipe')).toEqual([]);
  expect(container.textContent).toContain(OWN_TEAM_SENTENCE);
  expect(button('Adicionar as pessoas escolhidas a Produto')).toBeNull();
  expect(optionsOf('Na equipe')).toEqual(['Ana', 'Eu']);
  expect(button('Remover as pessoas escolhidas de Produto')).not.toBeNull();
});

test('Equipes: another team offers the people outside it, as before', async () => {
  await show(<TeamMembers team={team('Vendas', ['bia'], false)} users={users} />);

  expect(optionsOf('Fora da equipe')).toEqual(['Ana', 'Eu']);
  expect(container.textContent).not.toContain(OWN_TEAM_SENTENCE);
  expect(button('Adicionar as pessoas escolhidas a Vendas')).not.toBeNull();
});

test('a person’s teams: one’s own team is not in + Equipe, and a sentence says why', async () => {
  const teams = [team('Produto', ['eu'], true), team('Vendas', ['bia'], false)];
  await show(
    <PersonTeams
      teams={teams}
      currentTeamIds={[]}
      chosenIds={[]}
      disabled={false}
      onChange={() => {}}
    />,
  );

  act(() => button('Adicionar equipe')!.click());

  const offered = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  expect(offered).toEqual(['Vendas']);
  expect(container.textContent).toContain(OWN_TEAM_SENTENCE);
});

test('a person’s teams: nothing is said when every team can be chosen', async () => {
  await show(
    <PersonTeams
      teams={[team('Vendas', ['bia'], false)]}
      currentTeamIds={[]}
      chosenIds={[]}
      disabled={false}
      onChange={() => {}}
    />,
  );

  expect(container.textContent).not.toContain(OWN_TEAM_SENTENCE);
});
