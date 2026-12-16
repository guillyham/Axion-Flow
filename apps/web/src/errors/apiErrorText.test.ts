import { appErrorCodes } from '@rr/shared';
import { describe, expect, it } from 'vitest';
import '../i18n/index.js';
import { apiErrorText } from './apiErrorText.js';

describe('apiErrorText', () => {
  it('names the actual type limit rather than always claiming 25 MB', () => {
    expect(apiErrorText('file_too_large', { maxBytes: 10 * 1024 * 1024 })).toContain('10 MB');
    expect(apiErrorText('file_too_large', { maxBytes: 5 * 1024 * 1024 })).toContain('5 MB');
  });
  it('says an upload waits for the next hour, and when the company has no room for files', () => {
    expect(apiErrorText('rate_limited', { reason: 'uploads_per_hour', limitPerHour: 60 })).toBe(
      'Você já enviou 60 arquivos na última hora. Espere um pouco e tente de novo.',
    );
    expect(apiErrorText('upload_quota_exceeded', { maxBytes: 1024 })).toContain('espaço');
    expect(apiErrorText('zip_too_large', { maxFiles: 1000, maxBytes: 1024 ** 3 })).toBe(
      'Arquivos demais para um .zip: o limite é 1000 arquivos e 1 GB por download. Busque, escolha um tipo ou marque menos anexos.',
    );
  });
  // Every refusal the server can send has its own pt-BR sentence, so no English one shows.
  it.each([...appErrorCodes, 'internal', 'network'] as const)('%s has a pt-BR text', (code) => {
    const text = apiErrorText(code, undefined);
    expect(text).not.toContain('apiError.');
  });

  it('shows a custom report’s refusal in the database’s own words', () => {
    const details = { message: 'column "nme" does not exist', sqlState: '42703', position: 8 };

    expect(apiErrorText('report_query_failed', details)).toBe(
      'O banco de dados recusou a consulta: column "nme" does not exist',
    );
  });

  it('says a custom report was stopped at the time limit', () => {
    const details = { message: 'canceling statement due to statement timeout', sqlState: '57014' };

    expect(apiErrorText('report_query_failed', details)).toBe(
      'A consulta passou do tempo máximo e foi interrompida.',
    );
  });

  it('says why this server cannot run custom reports', () => {
    expect(apiErrorText('custom_reports_unavailable', { reason: 'several_companies' })).toContain(
      'mais de uma empresa',
    );
  });

  it('says why SQL cannot be a custom report', () => {
    expect(apiErrorText('custom_report_sql_refused', { reason: 'not_one_select' })).toBe(
      'Um relatório personalizado é uma única consulta SELECT (ou WITH … SELECT).',
    );
  });

  it('names why a follower may not edit', () => {
    expect(apiErrorText('forbidden', { reason: 'follower_only' })).toBe(
      'Quem segue a tarefa pode lê-la e comentar. Para editar, peça a quem a criou.',
    );
  });

  it('says who makes somebody a board’s admin', () => {
    expect(apiErrorText('forbidden', { reason: 'board_admin_only' })).toBe(
      'Só quem administra o quadro pode tornar alguém administrador dele.',
    );
  });

  it('says a missing switch of the profile', () => {
    expect(apiErrorText('forbidden', { permission: 'tasks.delete' })).toBe(
      'O seu perfil de permissão não permite isso.',
    );
  });

  // A board rule's message is written by the company, in pt-BR: it is the reason to show.
  it('keeps a board rule’s own message', () => {
    expect(apiErrorText('blocked', { message: 'Sem projeto não sai' })).toBe('Sem projeto não sai');
  });

  // Regras de colunas: the refusal says what the column asks for.
  it('says what a column rule asks for', () => {
    const details = {
      stageId: '01JCOLUNA00000000000000000',
      stageName: 'Entregue',
      unmet: [
        {
          ruleId: '01JREGRA000000000000000000',
          requirement: { kind: 'attachment_extension', extensions: ['.sql'] },
        },
      ],
      canOverride: false,
    };
    expect(apiErrorText('column_requirements_unmet', details)).toBe(
      'Para entrar em Entregue, anexe um arquivo .sql.',
    );
  });
});
