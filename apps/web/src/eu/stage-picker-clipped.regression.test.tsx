// @vitest-environment happy-dom
// Regression: in Ajustar horas the Etapa list of the first task showed only "Entregue" and
// "Abortado". The list opened upwards inside the scrolling task list, which cut off its top: the
// search box, the open-stages heading and the open stages. ListPicker's list is now SearchPicker's,
// fixed to the screen (so nothing around it can clip it) and always under the field.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, expect, test } from 'vitest';
import '../i18n/index.js';
import { ListPicker } from './ListPicker.js';

let root: Root | undefined;
let container: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function showStagePicker(onChange: (stageId: string) => void = () => undefined) {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  act(() =>
    root!.render(
      <ListPicker
        label="Etapa"
        value="doing"
        onChange={onChange}
        groups={[
          {
            heading: 'ETAPAS ABERTAS',
            options: [
              { value: 'todo', label: 'A fazer' },
              { value: 'doing', label: 'Em andamento' },
            ],
          },
          {
            heading: 'ETAPAS ENTREGUES',
            options: [
              { value: 'delivered', label: 'Entregue' },
              { value: 'aborted', label: 'Abortado' },
            ],
          },
        ]}
      />,
    ),
  );
}

const field = () => container.querySelector<HTMLButtonElement>('button[role="combobox"]')!;
const popover = () => container.querySelector<HTMLElement>('.search-picker__popover');
const optionNames = () =>
  [...container.querySelectorAll('[role="option"]')].map((option) => option.textContent);

test('the Etapa list is fixed to the screen, so a scrolling list around it cannot clip it', () => {
  showStagePicker();
  act(() => field().click());
  expect(popover()?.style.position).toBe('fixed');
});

test('the Etapa list shows its search box, both headings and every stage', () => {
  showStagePicker();
  act(() => field().click());
  expect(container.querySelector('input[role="combobox"]')).not.toBeNull();
  const headings = [...container.querySelectorAll('.search-picker__heading')].map(
    (heading) => heading.textContent,
  );
  expect(headings).toEqual(['ETAPAS ABERTAS', 'ETAPAS ENTREGUES']);
  expect(optionNames()).toEqual(['A fazer', 'Em andamento', 'Entregue', 'Abortado']);
});

test('the field shows the chosen stage, and picking another hands back its value', () => {
  let picked = '';
  showStagePicker((stageId) => (picked = stageId));
  expect(field().textContent).toBe('Em andamento');
  act(() => field().click());
  const delivered = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (option) => option.textContent === 'Entregue',
  );
  act(() => delivered!.click());
  expect(picked).toBe('delivered');
});
