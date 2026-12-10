// Eu › Ajustar registros › Ajustar horas: looking a task up in the dialog's list.
import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Narrows Ajustar horas to `text` and waits for the list to answer that search. The box sends its
 * text 200 ms after the last key, and the list then loads again: a row clicked before that is
 * replaced when the answer comes, and an editor opened on it starts over (empty hours, its Etapa
 * list closed), which made eu.spec.ts fail at the Etapa pick.
 */
export async function searchAdjust(page: Page, dialog: Locator, text: string): Promise<void> {
  const answered = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname.endsWith('/tasks/rows') && url.searchParams.get('search') === text;
  });
  await dialog.getByRole('textbox', { name: 'Buscar tarefa' }).fill(text);
  await answered;
  await expect(dialog.locator('.loading-placeholder')).toHaveCount(0);
}
