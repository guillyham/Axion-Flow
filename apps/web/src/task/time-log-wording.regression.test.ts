// Regression: Registro said "G T deu play em outra tarefa e o cronômetro daqui parou: 0:00:04"
// without naming the other task, and talked of a "cronômetro". Play and pause now read as work
// started and paused on the task; a switch names the task played instead (as a link), and a stop
// that happened by itself says why. Older switch events, which do not name the task, still read.
import type { TaskLogEntryResponse } from '@rr/shared';
import { describe, expect, test } from 'vitest';
import i18n from '../i18n/index.js';
import { logSentence, type LogContext } from './logSentences.js';
import { sentenceText } from './logText.js';

const context: LogContext = {
  taskNumber: 64186,
  createdFromNumber: null,
  mainNumber: null,
  stageName: (id) => ({ s2: 'Trabalhando' })[id] ?? '?',
  personName: (id) => ({ u1: 'G T' })[id] ?? '?',
  typeName: () => '?',
  projectName: () => '?',
  reopenReasonName: () => '?',
  day: (iso) => iso,
};

function entry(type: string, data: Record<string, unknown>): TaskLogEntryResponse {
  return { id: 'e', at: '2026-11-29T12:00:00.000Z', actor: null, type, data };
}

const fourSeconds = [{ durationSeconds: 4 }];

function textOf(type: string, data: Record<string, unknown>): string {
  return sentenceText(i18n.t, logSentence(entry(type, data), context), 'G T');
}

describe('play and pause in Registro', () => {
  test('play reads as work started on the task', () => {
    expect(textOf('time_entry.started', { after: { stageId: 's2' } })).toBe(
      'G T iniciou trabalho na tarefa, em Trabalhando',
    );
  });

  test('pause reads as work paused, with how long it counted', () => {
    expect(textOf('time_entry.stopped', { reason: 'paused', pieces: fourSeconds })).toBe(
      'G T pausou o trabalho na tarefa: 0:00:04',
    );
  });

  test('a switch names the task played instead, as a link', () => {
    const data = {
      reason: 'switched',
      switchedToTaskNumber: 1234,
      userId: 'u1',
      pieces: fourSeconds,
    };

    const sentence = logSentence(entry('time_entry.stopped', data), context);

    expect(sentence.taskLink).toBe(1234);
    expect(textOf('time_entry.stopped', data)).toBe(
      'G T pausou o trabalho na tarefa ao iniciar a #1234: 0:00:04',
    );
  });

  test('an older switch, which does not name the task, still reads', () => {
    const data = { reason: 'switched', userId: 'u1', pieces: fourSeconds };
    expect(textOf('time_entry.stopped', data)).toBe(
      'G T pausou o trabalho na tarefa ao iniciar outra tarefa: 0:00:04',
    );
  });

  test('stops that happened by themselves say why', () => {
    const byStage = { reason: 'stage', userId: 'u1', pieces: fourSeconds };
    const byUnassign = { reason: 'unassigned', userId: 'u1', pieces: fourSeconds };
    expect(textOf('time_entry.stopped', byStage)).toBe(
      'O trabalho de G T na tarefa foi pausado pela mudança de etapa: 0:00:04',
    );
    expect(textOf('time_entry.stopped', byUnassign)).toBe(
      'O trabalho de G T na tarefa foi pausado ao sair dos alocados: 0:00:04',
    );
  });

  test('no time sentence speaks of a "cronômetro"', () => {
    const keys = [
      'play',
      'pause',
      'pauseSwitched',
      'pauseSwitchedTo',
      'pauseStage',
      'pauseUnassigned',
    ];
    for (const key of keys) {
      expect(i18n.t(`taskLog.what.${key}`).toLowerCase()).not.toContain('cronômetro');
    }
  });
});
