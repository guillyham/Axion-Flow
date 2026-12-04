// @vitest-environment happy-dom
// Settings list options stay beside the search instead of creating a filter sidebar.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import '../i18n/index.js';
import { SettingsList } from './SettingsList.js';

test('settings expose archived rows beside the search without a filter panel', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <SettingsList
          title="Projetos"
          hint="Projetos da empresa"
          addForm={null}
          items={[
            { id: 'active', name: 'Projeto atual', archived: false },
            { id: 'old', name: 'Projeto antigo', archived: true },
          ]}
          isArchived={(row) => row.archived}
          searchText={(row) => [row.name]}
          emptyText="Nenhum projeto"
          renderRow={(row) => <li key={row.id}>{row.name}</li>}
        />,
      ),
    );
    expect(container.querySelector('aside, [role="complementary"]')).toBeNull();
    const toolbar = container.querySelector('.settings-list__toolbar')!;
    expect(toolbar.querySelector('input[type="search"]')).not.toBeNull();
    const archived = toolbar.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(archived).not.toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(1);
    act(() => archived.click());
    expect(container.querySelectorAll('li')).toHaveLength(2);
    act(() => archived.click());
    expect(container.querySelectorAll('li')).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
