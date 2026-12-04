// Regression: a title typed with accents and emoji, even with the accents as separate combining
// marks (as some keyboards and pasted PDFs produce them), is saved composed (NFC), shows on its
// card as typed, and the column search finds it without accents or capitals ("geracao" finds
// "Geração"). @rr/shared text.ts does the cleaning and the folding.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { pickIn } from './support/pickers.js';
import { logIn, seed } from './support/session.js';

function column(page: Page, stage: string): Locator {
  return page.getByRole('region', { name: stage, exact: true });
}

test('an accented title typed in the form is found on its card by a search without accents', async ({
  page,
}) => {
  const title = `Ajuste na geração de e-mails 👍🏽 “${Date.now()}”`;
  await logIn(page, seed.userA);
  await page.goto(`/boards/${seed.boardId}`);

  await page.getByRole('banner').getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nova tarefa' });
  // The accents as combining marks, and spaces around it that the save trims.
  await form
    .getByRole('textbox', { name: 'Título da tarefa' })
    .fill(`  ${title.normalize('NFD')} `);
  await pickIn(form, 'Tipo', 'Desenvolvimento');
  await pickIn(form, 'Projeto', seed.project.name);
  await form.getByRole('button', { name: 'Criar tarefa', exact: true }).click();
  await expect(form).toHaveCount(0);

  const backlog = column(page, 'Backlog');
  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill('GERACAO E-MAILS');
  const card = backlog.getByRole('article', { name: new RegExp(`${escapeRegExp(title)}$`) });
  await expect(card).toBeVisible();
  await expect(card.getByText(title, { exact: true })).toBeVisible();

  await page
    .getByRole('complementary', { name: 'Filtros', exact: true })
    .getByRole('searchbox', { name: 'Buscar na board' })
    .fill('geracao boleto');
  await expect(card).toHaveCount(0);
});

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
