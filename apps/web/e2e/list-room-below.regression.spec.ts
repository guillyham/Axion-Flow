// Regression (owner, 2026-12-11): "Adicionar tarefa encadeada" is the last thing on a task, so its
// list, which only opens downwards, had a few pixels of room and nothing to scroll to: a thin line
// nobody could use. The panel now makes room for it, and is as it was once the list closes.
import { expect, test } from '@playwright/test';
import { logIn, postJson, postTask, seed } from './support/session.js';

type Task = { number: number };

test.beforeEach(async ({ page }) => {
  expect(seed, 'RR_E2E_SEED from global-setup').toBeTruthy();
  await logIn(page, seed.userA);
});

/** A window wide enough for two columns, the owner's short one, and a phone. */
const WINDOWS = [
  { width: 1500, height: 900 },
  { width: 1280, height: 640 },
  { width: 390, height: 780 },
];

for (const size of WINDOWS) {
  test(`the list of the last button of a task can be used at ${size.width}×${size.height}`, async ({
    page,
  }) => {
    const typeName = `Conferir ${size.width} ${Date.now().toString(36)}`;
    await postJson(page, '/api/v1/task-types', { name: typeName });
    const task = await postTask<Task>(page, { boardId: seed.boardId, title: 'Lista no fim' });
    await page.setViewportSize(size);
    await page.goto(`/tasks/${task.number}`);
    const chain = page.getByRole('region', { name: 'Tarefas encadeadas' });
    const button = chain.getByRole('button', { name: 'Adicionar uma etapa às tarefas encadeadas' });
    await button.evaluate((element) => element.scrollIntoView({ block: 'end' }));
    const paddedBoxes = () =>
      page.evaluate(() => document.querySelectorAll('[style*="padding-bottom"]').length);
    expect(await paddedBoxes()).toBe(0);

    await button.click();

    const list = page.locator('.search-picker__popover');
    await expect(list).toBeVisible();
    const buttonBox = (await button.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(listBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
    expect(listBox.y + listBox.height).toBeLessThanOrEqual(size.height);
    expect(listBox.height).toBeGreaterThanOrEqual(180);

    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
    expect(await paddedBoxes()).toBe(0);

    await button.click();
    await page.keyboard.type(typeName);
    await list.getByRole('option', { name: typeName }).click();
    await expect(chain).toContainText(typeName);
  });
}
