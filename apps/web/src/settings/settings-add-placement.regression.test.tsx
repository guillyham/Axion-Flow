// @vitest-environment happy-dom
// New records belong below the quick search; opening a form must not expand the section header.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import '../i18n/index.js';
import { AddForm } from './SettingsForms.js';
import { SettingsList } from './SettingsList.js';

test.each([
  { table: false, empty: false },
  { table: true, empty: false },
  { table: false, empty: true },
  { table: true, empty: true },
])('new settings form stays below search (table=$table, empty=$empty)', ({ table, empty }) => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const saved = vi.fn();
  const closed = vi.fn();
  try {
    act(() =>
      root.render(
        <SettingsList
          title="Tags"
          hint="Tags da empresa"
          addForm={
            <AddForm
              title="Nova tag"
              openLabel="Adicionar tag"
              canSave
              isSaving={false}
              error={null}
              onClose={closed}
              onSubmit={(close) => {
                saved();
                close();
              }}
            >
              <input aria-label="Nome da nova tag" />
            </AddForm>
          }
          items={empty ? [] : [{ id: 'one', name: 'Tag existente' }]}
          isArchived={() => false}
          searchText={(row) => [row.name]}
          emptyText="Nenhuma tag"
          {...(table ? { columns: [{ key: 'name', label: 'Nome' }] } : {})}
          renderRow={(row) =>
            table ? (
              <tr key={row.id}>
                <td>{row.name}</td>
              </tr>
            ) : (
              <li key={row.id}>{row.name}</li>
            )
          }
        />,
      ),
    );
    const header = container.querySelector('.settings-section__header')!;
    const toolbar = container.querySelector('.settings-list__toolbar')!;
    const opener = () =>
      [...header.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Adicionar tag'),
      )!;
    act(() => opener().click());
    const form = container.querySelector<HTMLFormElement>('form[aria-label="Nova tag"]')!;
    expect(form).not.toBeNull();
    expect(header.contains(form)).toBe(false);
    expect(toolbar.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    const content = container.querySelector('table, .settings-list__rows, .settings-list__empty')!;
    expect(form.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(document.activeElement).toBe(form.querySelector('input'));
    if (!empty) expect(content.textContent).toContain('Tag existente');

    act(() =>
      form.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    );
    expect(container.querySelector('form')).toBeNull();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener());

    act(() => opener().click());
    act(() =>
      container
        .querySelector('form')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    );
    expect(saved).toHaveBeenCalledTimes(1);
    expect(container.querySelector('form')).toBeNull();
    expect(closed).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(opener());
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
