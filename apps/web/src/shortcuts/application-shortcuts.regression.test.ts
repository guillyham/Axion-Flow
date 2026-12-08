// Keep application commands in the shared inventory, and widget navigation keys documented.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { SHORTCUTS, matchesAppShortcut, normalizeShortcut, typesCharacter } from './shortcuts.js';

test('every help action has a unique id and a translated label', () => {
  expect(new Set(SHORTCUTS.map((shortcut) => shortcut.id)).size).toBe(SHORTCUTS.length);
  for (const shortcut of SHORTCUTS)
    expect(i18n.exists(`shortcuts.actions.${shortcut.id}`)).toBe(true);
});

test('application commands match the inventory and reject extra modifiers', () => {
  const event = {
    key: 'Enter',
    ctrlKey: true,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
  };
  expect(matchesAppShortcut(event, 'saveTask')).toBe(true);
  expect(matchesAppShortcut({ ...event, ctrlKey: false, metaKey: true }, 'sendComment')).toBe(true);
  expect(matchesAppShortcut({ ...event, altKey: true }, 'saveTask')).toBe(false);
  expect(matchesAppShortcut({ ...event, shiftKey: true }, 'saveTask')).toBe(false);
});

test('new application keyboard handlers use the inventory and document navigation keys', () => {
  const src = fileURLToPath(new URL('../', import.meta.url));
  const documentedKeys = new Set(
    SHORTCUTS.flatMap((shortcut) =>
      shortcut.bindings.map((binding) => normalizeShortcut(binding).split('-').at(-1)),
    ),
  );
  const problems: string[] = [];
  const walk = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.tsx?$/.test(path) || /\.test\./.test(path) || path.endsWith('shortcuts.ts')) continue;
      const source = ts.createSourceFile(
        path,
        readFileSync(path, 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (
          ts.isPropertyAccessExpression(node) &&
          ['ctrlKey', 'metaKey', 'altKey'].includes(node.name.text)
        ) {
          let owner: ts.Node | undefined = node.parent;
          while (owner && !ts.isFunctionLike(owner)) owner = owner.parent;
          // Modified mouse clicks retain their native navigation behaviour; these are not key commands.
          const mouseHandler =
            owner &&
            ts.isFunctionLike(owner) &&
            owner.parameters.some((parameter) =>
              /MouseEvent/.test(parameter.type?.getText(source) ?? ''),
            );
          if (!mouseHandler) problems.push(`${entry.name}: modifier key outside shared matcher`);
        }
        if (
          ts.isBinaryExpression(node) &&
          [
            ts.SyntaxKind.EqualsEqualsEqualsToken,
            ts.SyntaxKind.ExclamationEqualsEqualsToken,
          ].includes(node.operatorToken.kind)
        ) {
          const property = ts.isPropertyAccessExpression(node.left) ? node.left : null;
          // Only a keyboard event's key: other objects have `key` fields too (a filter field's
          // `spec.key === 'urgentValues'` in FilterSidebar.tsx is not a keyboard shortcut).
          const isEventKey = /event$/i.test(property?.expression.getText(source) ?? '');
          if (property?.name.text === 'key' && isEventKey && ts.isStringLiteral(node.right)) {
            if (!documentedKeys.has(normalizeShortcut(node.right.text)))
              problems.push(`${entry.name}: undocumented ${node.right.text}`);
          }
        }
        if (
          ts.isCallExpression(node) &&
          ts.isIdentifier(node.expression) &&
          node.expression.text === 'matchesAppShortcut'
        ) {
          const id = node.arguments[1];
          if (
            !id ||
            !ts.isStringLiteral(id) ||
            !SHORTCUTS.some((shortcut) => shortcut.group === 'app' && shortcut.id === id.text)
          )
            problems.push(`${entry.name}: unknown application shortcut`);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  };
  walk(src);
  expect(problems).toEqual([]);
});

test('a typed character starts a select search; Space and shortcuts do not', () => {
  const press = {
    key: 'm',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
  };
  expect(typesCharacter(press)).toBe(true);
  expect(typesCharacter({ ...press, key: 'M', shiftKey: true })).toBe(true);
  expect(typesCharacter({ ...press, key: ' ' })).toBe(false);
  expect(typesCharacter({ ...press, key: 'ArrowDown' })).toBe(false);
  expect(typesCharacter({ ...press, ctrlKey: true })).toBe(false);
});
