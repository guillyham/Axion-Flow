// Runrun.it descriptions as the importer stores them (descriptionOf), from real answers.
import { describe, expect, test } from 'vitest';
import { descriptionOf } from './task-details.js';

// Regression: an imported checklist lost its ticks and showed as plain bullets.
describe('descriptionOf with a Runrun.it checklist', () => {
  test('keeps each tick, item by item (sample from task #57770)', () => {
    const fromRunrunit =
      '<ul data-checked="false"><li>atualizar</li></ul>' +
      '<ul data-checked="true"><li>autobloqueio</li><li><s>filtros (exportação não funciona)</s></li></ul>' +
      '<p><br></p>';
    expect(descriptionOf(fromRunrunit)).toBe(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false">atualizar</li></ul>' +
        '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">autobloqueio</li>' +
        '<li data-type="taskItem" data-checked="true"><s>filtros (exportação não funciona)</s></li></ul>',
    );
  });
});

// Regression: Quill (Runrun.it's editor) writes a blank line as an empty paragraph between
// paragraphs. Ours already spaces paragraphs, so each one showed as a double gap.
describe('descriptionOf with Quill blank lines', () => {
  test('a blank line between paragraphs becomes a plain paragraph break (sample from task #64173)', () => {
    const fromRunrunit =
      '<p>Objetivo dessa tarefa é revisar os relatórios.</p><p><br></p>' +
      '<p>precisa conferir se os totais batem.</p><p><br></p>' +
      '<p>se tiver duvida, anota para perguntar na reuniao</p>';

    expect(descriptionOf(fromRunrunit)).toBe(
      '<p>Objetivo dessa tarefa é revisar os relatórios.</p>' +
        '<p>precisa conferir se os totais batem.</p>' +
        '<p>se tiver duvida, anota para perguntar na reuniao</p>',
    );
  });

  test('several blank lines in a row, and blank lines at the start, leave no gap of their own', () => {
    const fromRunrunit =
      '<p><br></p><p>Antes</p><p><br></p><p>&nbsp;</p><p></p><ul><li>item</li></ul><p><br></p><p>Depois</p>';

    expect(descriptionOf(fromRunrunit)).toBe('<p>Antes</p><ul><li>item</li></ul><p>Depois</p>');
  });

  test('a description made only of blank lines is empty', () => {
    expect(descriptionOf('<p><br></p><p><br></p>')).toBeNull();
  });
});
