// Modals fit their content (owner report, 2026-12-03): the board's Automações modal had a fixed,
// near-full-screen height, so a short panel sat above a large empty area. Every class a <dialog>
// carries may set a width or a max-height, never a fixed height, except the few dialogs below
// whose fixed frame is deliberate. e2e/modal-sizing.regression.spec.ts checks the rendered result.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = fileURLToPath(new URL('..', import.meta.url));

/** Dialog classes allowed a fixed height, and why. */
const FIXED_HEIGHT_ALLOWED: Record<string, string> = {
  // Ajustar registros (eu-adj.html): a day's timeline drawn to the hour grid of the prototype.
  'eu-adjust': 'the prototype draws a fixed-size day timeline',
  // The task window is a screen of its own over the board, not a dialog sized by its content.
  'task-window': 'full-screen task window',
  // Restaurar backup: the whole screen while the app is closed, with nothing behind to see.
  restoring: 'full screen while a backup is restored',
  // Personalizar cards: a drawer down the window's right edge, full height by design.
  'side-panel': 'full-height side drawer',
  // Configurações: one size for every tab, so switching tabs never resizes it (owner, 2026-12-03).
  'modal--settings': 'the settings panel keeps one size across its tabs',
  // Meu perfil, a small Configurações (owner pick B, 2026-12-03): the same rule for its sections.
  'modal--profile': 'Meu perfil keeps one size across its sections',
  // Configurações do quadro: Geral and Automações share one size (owner, 2026-12-03).
  'modal--board-settings': 'board Configurações keeps one size across its tabs',
};

/**
 * Modals that keep one size across their tabs take it from a standard frame in tokens.css
 * (--modal-frame-*), so the same kind of modal is the same size everywhere (owner, 2026-12-03).
 */
const STANDARD_FRAME_MODALS = ['modal--profile', 'modal--board-settings'];

function filesEndingWith(dir: string, ending: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesEndingWith(path, ending);
    return path.endsWith(ending) ? [path] : [];
  });
}

/** Every class name written on a <dialog> element in the app's components. */
function dialogClasses(): Set<string> {
  const classes = new Set<string>();
  const dialogTag = /<dialog\b[^>]{0,400}?className=["`{]+([^"`}]+)/g;
  for (const path of filesEndingWith(SRC, '.tsx')) {
    for (const match of readFileSync(path, 'utf8').matchAll(dialogTag)) {
      for (const name of match[1]!.split(/\s+/)) {
        if (/^[a-z][\w-]*$/.test(name)) classes.add(name);
      }
    }
  }
  return classes;
}

interface CssRule {
  file: string;
  selector: string;
  body: string;
}

function cssRules(): CssRule[] {
  return filesEndingWith(join(SRC, 'styles'), '.css').flatMap((path) => {
    const css = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((match) => ({
      file: path.slice(SRC.length),
      selector: match[1]!.trim(),
      body: match[2]!,
    }));
  });
}

/** The classes of the element a selector styles: its last compound, before any pseudo-element. */
function targetClasses(selector: string): string[] {
  const lastCompound = selector.split(/[\s>+~]+/).pop() ?? '';
  return [...lastCompound.split('::')[0]!.matchAll(/\.([\w-]+)/g)].map((match) => match[1]!);
}

describe('modal sizing', () => {
  it('finds the dialog classes it guards', () => {
    const classes = dialogClasses();
    expect(classes).toContain('modal');
    expect(classes).toContain('modal--settings');
    expect(classes).toContain('modal--board-settings');
  });

  it('gives no modal a fixed height, so each fits its content', () => {
    const classes = dialogClasses();
    // `min-height: 0` only lets a flex body shrink to scroll; it fixes nothing.
    const fixedHeight = /(^|;|\s)(height|min-height)\s*:(?!\s*0\s*;)/;
    const offenders = cssRules().flatMap((rule) =>
      rule.selector.split(',').flatMap((selector) => {
        const styled = targetClasses(selector).filter((name) => classes.has(name));
        const isAllowed = styled.some((name) => name in FIXED_HEIGHT_ALLOWED);
        if (styled.length === 0 || isAllowed || !fixedHeight.test(rule.body)) return [];
        return [`${rule.file}: ${selector.trim()}`];
      }),
    );
    expect(offenders).toEqual([]);
  });

  it.each(STANDARD_FRAME_MODALS)('sizes %s with a standard frame', (name) => {
    const ownRules = cssRules().filter((rule) =>
      rule.selector.split(',').some((selector) => selector.trim() === `.${name}`),
    );
    const body = ownRules.map((rule) => rule.body).join(';');
    expect(body).toMatch(/(^|;|\s)width\s*:[^;]*var\(--modal-frame-[\w-]+-width\)/);
    expect(body).toMatch(/(^|;|\s)height\s*:[^;]*var\(--modal-frame-[\w-]+-height\)/);
  });
});
