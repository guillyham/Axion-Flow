// The searchable pickers (SearchPicker.tsx): the new-task form's Quadro, Etapa, Tipo and Projeto,
// and Automações' types. A field opens a search box over a list of options; the field, and its
// list, are named by the picker's label. Specs that only need a value picked use `pickIn`.
import { expect, type Locator } from '@playwright/test';

/**
 * The field of the picker labelled `field`; its text is the chosen option (or the placeholder).
 * Its name is the label then the value ("Tipo Revisão"), so it starts with the label: another
 * combobox that only contains the word ("Buscar tipo") is not it.
 */
export function pickerField(form: Locator, field: string): Locator {
  return form.getByRole('combobox', { name: new RegExp(`^${escaped(field)}( |$)`) });
}

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** An option whose name starts with `name`: Tipo rows also read out the type's time ("02h00"). */
export function optionNamed(scope: Locator, name: string): Locator {
  return scope.getByRole('option', { name: new RegExp(`^${escaped(name)}( |$)`) });
}

/** Opens the picker, searches for the option and clicks it. */
export async function pickIn(form: Locator, field: string, name: string): Promise<void> {
  await pickerField(form, field).click();
  const listbox = form.getByRole('listbox', { name: field, exact: true });
  await expect(listbox).toBeVisible();
  await form.getByRole('combobox', { name: /^Digite para procurar/ }).fill(name);
  await optionNamed(listbox, name).first().click();
  await expect(listbox).toHaveCount(0);
}
