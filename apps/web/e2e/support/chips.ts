// The chip pickers (ChipPicker.tsx) of board Configurações › Acesso and Novo quadro: a group named
// by its label ("Equipes", "Pessoas no quadro") holding one chip per chosen team or person, and an
// add button ("Adicionar equipe") that opens a searchable list of the rest.
import { expect, type Locator } from '@playwright/test';
import { optionNamed } from './pickers.js';

/** The chip group labelled `label`. */
export function chipGroup(scope: Locator, label: string): Locator {
  return scope.getByRole('region', { name: label, exact: true });
}

/** The chip of `name` in the group. */
export function chip(group: Locator, name: string): Locator {
  return group.getByRole('listitem').filter({ hasText: name });
}

/** Opens the group's list with `addLabel`, searches for `name` and picks it. */
export async function addChip(group: Locator, addLabel: string, name: string): Promise<void> {
  await group.getByRole('button', { name: addLabel }).click();
  await group.getByRole('combobox', { name: /^Digite para procurar/ }).fill(name);
  await optionNamed(group.getByRole('listbox'), name).first().click();
  await expect(chip(group, name)).toBeVisible();
}
