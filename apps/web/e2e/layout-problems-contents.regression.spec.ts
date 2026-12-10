// Regression (2026-12-10): the viewport sweep reported every control of the stacked task screen as
// "cut by div.task-screen__main [0×0]". That box is `display: contents` there: it has no box, so
// its computed `overflow: hidden` cuts nothing. The checker skips such ancestors, and still reports
// a real box that hides a control.
import { expect, test } from '@playwright/test';
import { layoutProblems } from './support/layout-problems.js';

test('a display: contents ancestor with overflow hidden cuts nothing', async ({ page }) => {
  await page.setContent(`
    <div style="display: contents; overflow: hidden">
      <button style="margin: 40px">Descrição</button>
    </div>`);

  expect(await layoutProblems(page)).toEqual([]);
});

test('a real box that hides overflow and cuts a control is still reported', async ({ page }) => {
  await page.setContent(`
    <div style="width: 60px; height: 20px; overflow: hidden">
      <button style="margin-top: 40px">Descrição</button>
    </div>`);

  const problems = await layoutProblems(page);
  expect(problems.some((problem) => problem.includes('control cut by'))).toBe(true);
});
