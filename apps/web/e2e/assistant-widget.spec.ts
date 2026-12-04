// The history assistant lives in the top bar's Axion Flow mark. Opening it flies a bubble out of
// the mark; the bubble can be dragged (mouse or arrow keys) and snaps to the nearest edge, its
// place is remembered per person and stays on screen when the window shrinks, and closing it flies
// it back into the mark. The panel traps focus, closes with Esc and keeps the conversation.
import { expect, test, type Page } from '@playwright/test';
import { logIn, seed } from './support/session.js';

const dock = (page: Page) =>
  page.getByRole('banner').getByRole('button', { name: 'Assistente do histórico', exact: true });
const bubble = (page: Page) => page.getByRole('button', { name: 'Assistente do histórico aberto' });
const panel = (page: Page) => page.getByRole('dialog', { name: 'Assistente do histórico' });

async function openAssistant(page: Page) {
  await dock(page).click();
  await expect(panel(page)).toBeVisible();
}

async function bubbleBox(page: Page) {
  const box = await bubble(page).boundingBox();
  if (!box) throw new Error('the assistant bubble is not on screen');
  return box;
}

async function dragBubbleTo(page: Page, x: number, y: number) {
  // Wait for the bubble to finish flying out of the mark before grabbing it.
  await expect(bubble(page)).not.toHaveClass(/assistant-bubble--docked/);
  const box = await bubbleBox(page);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 12 });
  await page.mouse.up();
}

test('the mark in the top bar opens the assistant, and closing flies the bubble back into it', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await expect(bubble(page)).toHaveCount(0);
  await expect(dock(page)).toHaveAttribute('aria-expanded', 'false');
  await openAssistant(page);
  await expect(dock(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(bubble(page)).toBeVisible();

  // A click on the bubble (no drag) closes it: it lands in the mark and focus goes there.
  await expect(bubble(page)).not.toHaveClass(/assistant-bubble--docked/);
  await bubble(page).click();
  await expect(panel(page)).toBeHidden();
  await expect(bubble(page)).toHaveCount(0);
  await expect(dock(page)).toBeFocused();
});

test('the open bubble is the bare mark, the size of the top-bar icons, on no disc', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  await expect.poll(async () => (await bubbleBox(page)).x).toBeGreaterThan(1440 - 120);
  const box = await bubbleBox(page);
  expect(Math.round(box.width)).toBe(32);
  expect(Math.round(box.height)).toBe(32);
  await expect(bubble(page)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(bubble(page)).toHaveCSS('border-top-width', '0px');
});

test('dragging snaps the bubble to the nearest edge and the place survives a reload', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  await expect.poll(async () => (await bubbleBox(page)).x).toBeGreaterThan(1440 - 120);

  await dragBubbleTo(page, 300, 450);
  await expect(bubble(page)).toHaveAttribute('data-edge', 'left');
  await expect.poll(async () => (await bubbleBox(page)).x).toBeLessThan(40);
  // A drag is not a click: the panel stayed open.
  await expect(panel(page)).toBeVisible();

  await page.reload();
  await openAssistant(page);
  await expect(bubble(page)).toHaveAttribute('data-edge', 'left');
  await expect
    .poll(async () => {
      const box = await bubbleBox(page);
      return Math.abs(box.y + box.height / 2 - 450);
    })
    .toBeLessThan(40);
});

// Regression: the drag used to re-render the panel and its conversation, and resize the panel,
// on every pointer move, which made it lag. Mid-drag only transforms change now.
test('mid-drag the bubble and panel move by transform alone, without resizing the panel', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  // Wait for the bubble to land at its edge before grabbing it.
  await expect.poll(async () => (await bubbleBox(page)).x).toBeGreaterThan(1440 - 120);
  const box = await bubbleBox(page);
  const renderedStyle = async () => ({
    bubble: await bubble(page).evaluate((element: HTMLElement) => [
      element.style.left,
      element.style.top,
    ]),
    panel: await panel(page).evaluate((element: HTMLElement) => [
      element.style.left,
      element.style.top,
      element.style.width,
      element.style.height,
    ]),
  });
  const before = await renderedStyle();

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(700, 300, { steps: 30 });

  await expect(bubble(page)).toHaveCSS('transform', /matrix/);
  await expect(panel(page)).toHaveCSS('transform', /matrix/);
  expect(await renderedStyle()).toEqual(before);
  const draggedBox = await bubbleBox(page);
  expect(Math.abs(draggedBox.x + draggedBox.width / 2 - 700)).toBeLessThan(8);

  await page.mouse.up();
  await expect(panel(page)).toHaveCSS('transform', 'none');
  await expect(bubble(page)).toHaveAttribute('data-edge', 'top');
});

test('the bubble stays inside the window when it shrinks', async ({ page }) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  await dragBubbleTo(page, 1400, 880);
  await page.setViewportSize({ width: 500, height: 400 });
  await expect
    .poll(async () => {
      const box = await bubbleBox(page);
      return box.x + box.width <= 500 && box.y + box.height <= 400 && box.x >= 0 && box.y >= 0;
    })
    .toBe(true);
});

test('arrow keys move the bubble between edges, for people who do not use a mouse', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  await bubble(page).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(bubble(page)).toHaveAttribute('data-edge', 'left');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowRight');
  await expect(bubble(page)).toHaveAttribute('data-edge', 'right');
  await expect(bubble(page)).toBeFocused();
});

test('the panel traps focus, closes with Esc and keeps the conversation across pages', async ({
  page,
}) => {
  await logIn(page, seed.userA);
  await openAssistant(page);
  const field = panel(page).getByRole('textbox', { name: 'Sua pergunta' });
  await expect(field).toBeFocused();

  await field.fill('quais tarefas de relatório?');
  await field.press('Enter');
  await expect(panel(page).getByText('quais tarefas de relatório?')).toBeVisible();

  // Tab from the last control wraps to the first one inside the panel.
  for (let press = 0; press < 8; press += 1) await page.keyboard.press('Tab');
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]')))
    .toBe(true);

  await page.keyboard.press('Escape');
  await expect(panel(page)).toBeHidden();
  await expect(dock(page)).toBeFocused();

  await page.getByRole('link', { name: 'Eu' }).first().click();
  await openAssistant(page);
  await expect(panel(page).getByText('quais tarefas de relatório?')).toBeVisible();
  await panel(page).getByRole('button', { name: 'Limpar conversa' }).click();
  await expect(panel(page).getByText('quais tarefas de relatório?')).toBeHidden();
});
