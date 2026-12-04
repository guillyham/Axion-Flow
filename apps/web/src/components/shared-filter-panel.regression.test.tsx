// @vitest-environment happy-dom
// The reused sidebar exposes working urgency filters instead of a non-filtering placeholder.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { NO_FILTERS } from '../board/filters.js';
import { FilterSidebar } from './FilterSidebar.js';

test('the shared panel lets a task list select urgent tasks', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const changed = vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <FilterSidebar
          filters={NO_FILTERS}
          choices={{}}
          onChange={changed}
          onCollapse={() => {}}
        />,
      ),
    );
    const search = container.querySelector<HTMLInputElement>('.filters__search input')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        search,
        'urgente',
      );
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => container.querySelector<HTMLButtonElement>('.filter-field__button')!.click());
    const urgent = [...container.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find(
      (option) => option.textContent?.trim() === 'Urgentes',
    )!;
    act(() => urgent.click());
    expect(changed).toHaveBeenCalledWith({ ...NO_FILTERS, urgentValues: ['true'] });
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
