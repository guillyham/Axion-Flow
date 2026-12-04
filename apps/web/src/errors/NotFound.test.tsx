// @vitest-environment happy-dom
// What a link to something that cannot be shown draws (NotFound.tsx): it names what was asked for,
// says plainly why it may be missing without telling "deleted" from "hidden" (CLAUDE.md: what the
// person cannot see is a 404), and offers ways on: the last board, Buscar tarefas and Eu.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n/index.js';
import { NotFound, type NotFoundProps } from './NotFound.js';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, ...rest }: Record<string, unknown>) => {
    const filled = Object.entries((params ?? {}) as Record<string, string>).reduce(
      (path, [name, value]) => path.replace(`$${name}`, value),
      to as string,
    );
    return (
      <a href={filled} {...rest}>
        {children as ReactNode}
      </a>
    );
  },
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

function render(props: Partial<NotFoundProps> = {}) {
  const all: NotFoundProps = {
    subject: { kind: 'task', number: 64226 },
    isAdmin: false,
    lastBoardId: 'board-161',
    ...props,
  };
  act(() => root.render(<NotFound {...all} />));
}

const heading = () => container.querySelector('h1')?.textContent;
const links = () =>
  [...container.querySelectorAll('a')].map((link) => [link.textContent, link.getAttribute('href')]);
const buttons = () => [...container.querySelectorAll('button')].map((button) => button.textContent);

describe('a task that cannot be shown', () => {
  it('names the task number in the heading', () => {
    render();

    expect(heading()).toBe('Tarefa #64226 não encontrada');
  });

  it('says it may have been deleted or be on a board the person does not see', () => {
    render();

    expect(container.textContent).toContain(
      'Ela pode ter sido apagada ou estar em um quadro que você não vê.',
    );
  });

  it('offers the last board, Buscar tarefas and Eu', () => {
    render();

    expect(links()).toEqual([
      ['Voltar para o quadro', '/boards/board-161'],
      ['Abrir Eu', '/eu'],
    ]);
    expect(buttons()).toEqual(['Buscar tarefas']);
  });

  it('leads to Quadros when no board was opened yet', () => {
    render({ lastBoardId: null });

    expect(links()[0]).toEqual(['Voltar para Quadros', '/boards']);
  });

  it('puts the cursor in the top bar search when Buscar tarefas is pressed', () => {
    const search = document.createElement('input');
    search.className = 'search-everything__input';
    document.body.append(search);
    render();

    act(() => container.querySelector('button')!.click());

    expect(document.activeElement).toBe(search);
  });

  it('has no number to name when the address has none', () => {
    render({ subject: { kind: 'task', number: null } });

    expect(heading()).toBe('Tarefa não encontrada');
  });
});

describe('the administrator hint', () => {
  it('tells an administrator, who sees every task, that it was deleted or never existed', () => {
    render({ isAdmin: true });

    expect(container.textContent).toContain('Você é administrador e vê todas as tarefas');
    expect(container.textContent).toContain('não vão para uma lixeira');
  });

  it('is not shown to anyone else', () => {
    render({ isAdmin: false });

    expect(container.textContent).not.toContain('administrador');
  });

  it('is not shown for an unknown address', () => {
    render({ subject: { kind: 'page' }, isAdmin: true });

    expect(container.textContent).not.toContain('administrador');
  });
});

describe('the other things a link can point to', () => {
  it.each([
    [{ kind: 'board', boardId: 'board-9' }, 'Quadro não encontrado'],
    [{ kind: 'project' }, 'Projeto não encontrado'],
    [{ kind: 'client' }, 'Cliente não encontrado'],
    [{ kind: 'person' }, 'Pessoa não encontrada'],
    [{ kind: 'page' }, 'Página não encontrada'],
  ] as const)('%o says "%s"', (subject, title) => {
    render({ subject });

    expect(heading()).toBe(title);
  });

  it('does not offer to go back to the board that is missing', () => {
    render({ subject: { kind: 'board', boardId: 'board-161' }, lastBoardId: 'board-161' });

    expect(links()[0]).toEqual(['Voltar para Quadros', '/boards']);
  });
});

describe('inside a task window', () => {
  it('shows what is missing and why, without the ways out the window already has', () => {
    render({ placement: 'window' });

    expect(heading()).toBeUndefined();
    expect(container.querySelector('h2')?.textContent).toBe('Tarefa #64226 não encontrada');
    expect(links()).toEqual([]);
    expect(buttons()).toEqual([]);
  });
});
