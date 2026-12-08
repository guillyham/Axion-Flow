// The API wiki's reference filters (ApiReference.tsx): Método HTTP and Recurso are searchable
// select fields. A resource is picked by its exact name, because pickIn's "starts with" match
// would take "Tarefas seguintes", listed first, for "Tarefas".
import { expect, type Locator } from '@playwright/test';
import { pickerField } from './pickers.js';

/** Opens the filter `field`, searches for `choice` and clicks the option with exactly that name. */
export async function filterReference(scope: Locator, field: string, choice: string) {
  await pickerField(scope, field).click();
  const listbox = scope.getByRole('listbox', { name: field, exact: true });
  await expect(listbox).toBeVisible();
  await scope.getByRole('combobox', { name: /^Digite para procurar/ }).fill(choice);
  await listbox.getByRole('option', { name: choice, exact: true }).click();
  await expect(listbox).toHaveCount(0);
}
