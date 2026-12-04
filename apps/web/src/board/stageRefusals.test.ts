import { describe, expect, it } from 'vitest';
import { ApiError } from '../api.js';
import i18n from '../i18n/index.js';
import { stageRefusalText } from './stageRefusals.js';

// The app's own pt-BR texts, so the test reads what people read.
const t = i18n.t.bind(i18n);

function stageFixed(reason: string): ApiError {
  return new ApiError(422, 'stage_fixed', 'English message', { reason });
}

describe('what the column dialogs say when the server refuses a change', () => {
  it('says each stage_fixed reason in pt-BR', () => {
    expect(stageRefusalText(t, stageFixed('last_done_stage'))).toBe(
      'A última etapa de entrega não pode deixar de ser entrega: o quadro precisa de uma para entregar tarefas.',
    );
    expect(stageRefusalText(t, stageFixed('backlog_fixed'))).toBe(
      'O Backlog é a primeira coluna do quadro: não se move nem conta tempo, só o nome muda.',
    );
    expect(stageRefusalText(t, stageFixed('last_open_stage'))).toBe(
      'O quadro precisa de pelo menos uma coluna aberta: é onde entram as tarefas novas.',
    );
    expect(stageRefusalText(t, stageFixed('done_stages_last'))).toBe(
      'As etapas de entrega ficam no fim do quadro.',
    );
  });

  it('says an aborted column that is not done in pt-BR', () => {
    const invalid = new ApiError(400, 'validation', 'Invalid input', {
      issues: [{ path: 'isAborted', message: 'Only a done stage can be aborted' }],
    });
    expect(stageRefusalText(t, invalid)).toBe('Só uma etapa de entrega pode ser abortada.');
  });

  it('falls back to the server’s message for anything else', () => {
    const other = new ApiError(403, 'forbidden', 'Not allowed');
    expect(stageRefusalText(t, other)).toBe('Não foi possível salvar a coluna: Not allowed');
  });
});
