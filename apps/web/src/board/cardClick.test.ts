// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { isCardOpeningClick, isCardOpeningKey } from './cardClick.js';

let card: HTMLElement;

beforeEach(() => {
  document.body.innerHTML = `
    <article class="card" tabindex="0">
      <div class="card__body">
        <span class="card__number">#7</span>
        <span class="card__actions"><button class="card-menu__button">⋯</button></span>
        <ul class="avatars"><li>EC</li></ul>
        <h3><a href="/tasks/7">Título</a></h3>
        <button class="card-labels"><span class="type-chip">Web</span></button>
        <input type="checkbox" class="card-checkbox" />
        <span class="card-counts">1</span>
        <dialog open><p class="inside-dialog">Apagar?</p></dialog>
      </div>
    </article>`;
  card = document.querySelector('article')!;
});

type Modifiers = Partial<
  Pick<MouseEvent, 'button' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>
>;

function clickOn(selector: string, extra: Modifiers = {}) {
  return {
    target: card.querySelector(selector) ?? card,
    currentTarget: card,
    button: 0,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    ...extra,
  };
}

describe('isCardOpeningClick', () => {
  it('opens the task from a click on the card’s body, its number, avatars or counts', () => {
    expect(isCardOpeningClick(clickOn('.card__body'))).toBe(true);
    expect(isCardOpeningClick(clickOn('.card__number'))).toBe(true);
    expect(isCardOpeningClick(clickOn('.avatars li'))).toBe(true);
    expect(isCardOpeningClick(clickOn('.card-counts'))).toBe(true);
  });

  it('leaves the card’s own controls to do their own thing', () => {
    expect(isCardOpeningClick(clickOn('.card-menu__button'))).toBe(false);
    expect(isCardOpeningClick(clickOn('.type-chip'))).toBe(false);
    expect(isCardOpeningClick(clickOn('.card-checkbox'))).toBe(false);
    // The title is a link of its own: it already opens the task.
    expect(isCardOpeningClick(clickOn('h3 a'))).toBe(false);
  });

  it('leaves a dialog opened from the card alone', () => {
    expect(isCardOpeningClick(clickOn('.inside-dialog'))).toBe(false);
  });

  it('ignores a click from outside the card’s own elements (a portal bubbling through React)', () => {
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    expect(isCardOpeningClick({ ...clickOn('.card__body'), target: elsewhere })).toBe(false);
  });

  it('ignores a modified or non-primary click', () => {
    expect(isCardOpeningClick(clickOn('.card__body', { ctrlKey: true }))).toBe(false);
    expect(isCardOpeningClick(clickOn('.card__body', { metaKey: true }))).toBe(false);
    expect(isCardOpeningClick(clickOn('.card__body', { shiftKey: true }))).toBe(false);
    expect(isCardOpeningClick(clickOn('.card__body', { button: 1 }))).toBe(false);
  });
});

describe('isCardOpeningKey', () => {
  const keyOn = (target: Element, key: string) => ({ key, target, currentTarget: card });

  it('opens the task with Enter on the focused card', () => {
    expect(isCardOpeningKey(keyOn(card, 'Enter'))).toBe(true);
  });

  it('leaves other keys, and Enter on the card’s own controls, alone', () => {
    expect(isCardOpeningKey(keyOn(card, ' '))).toBe(false);
    expect(isCardOpeningKey(keyOn(card.querySelector('.card-menu__button')!, 'Enter'))).toBe(false);
  });
});
