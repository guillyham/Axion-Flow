// @vitest-environment happy-dom
// Month navigation keeps reviewed year choices while clearing a previously focused day.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import '../i18n/index.js';
import { CalendarSelection } from './HolidayCalendarSelection.js';

test('changing month leaves the old day agenda and retains unchecked dates in the year selection', async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient();
  const data = {
    sourceUrl: 'https://feriados.niceatc.api.br/',
    municipalFound: true,
    items: [
      { name: 'City anniversary', holidayOn: '2026-01-25', kind: 'municipal' as const },
      { name: 'Carnaval', holidayOn: '2026-02-17', kind: 'optional' as const },
    ],
  };
  const show = async (month: number) =>
    act(async () =>
      root.render(
        <QueryClientProvider client={client}>
          <CalendarSelection
            month={{ year: 2026, month }}
            holidays={[]}
            data={data}
            userId={undefined}
            mayEdit
            citySelected
          />
        </QueryClientProvider>,
      ),
    );
  try {
    await show(0);
    act(() =>
      container
        .querySelector<HTMLButtonElement>('[aria-label="25/01/2026 City anniversary"]')!
        .click(),
    );
    expect(container.querySelector('aside h4')?.textContent).toContain('25');
    act(() => container.querySelector<HTMLInputElement>('aside input')!.click());
    expect(container.textContent).toContain('0 datas selecionadas');
    await show(1);
    expect(container.querySelector('aside h4')?.textContent).toBe('Neste mês');
    expect(container.querySelector('aside')?.textContent).toContain('Carnaval');
    expect(container.textContent).toContain('0 datas selecionadas');
  } finally {
    act(() => root.unmount());
    client.clear();
    container.remove();
  }
});
