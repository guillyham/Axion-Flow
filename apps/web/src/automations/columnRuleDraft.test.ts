import { describe, expect, it } from 'vitest';
import { bodyOf, draftOf, emptyDraft, withTypeTicked } from './columnRuleDraft.js';

describe('a column rule being written', () => {
  it('requires nonempty description text and preserves literal punctuation', () => {
    const draft = {
      ...emptyDraft,
      stageId: 'done',
      kind: 'description_text' as const,
      requiredText: '  R&D 100%_done  ',
    };
    expect(bodyOf(draft)).toMatchObject({
      ok: true,
      body: { requirement: { kind: 'description_text', text: 'R&D 100%_done' } },
    });
    expect(bodyOf({ ...draft, requiredText: '  ' })).toMatchObject({
      ok: false,
      problem: 'noText',
    });
  });
  it('becomes the body the server takes, for every type', () => {
    const draft = { ...emptyDraft, stageId: 'entregue', extensionsText: 'SQL, .zip' };

    expect(bodyOf(draft)).toEqual({
      ok: true,
      body: {
        stageId: 'entregue',
        requirement: { kind: 'attachment_extension', extensions: ['.sql', '.zip'] },
        taskTypeIds: null,
      },
    });
  });

  it('for some types, sends the ones ticked', () => {
    const draft = withTypeTicked(
      { ...emptyDraft, stageId: 'entregue', extensionsText: '.sql', isForEveryType: false },
      'banco',
      true,
    );

    expect(bodyOf(draft)).toMatchObject({ ok: true, body: { taskTypeIds: ['banco'] } });
  });

  it('says what is missing: the column, an extension, a type', () => {
    expect(bodyOf({ ...emptyDraft, extensionsText: '.sql' })).toMatchObject({
      ok: false,
      problem: 'noColumn',
    });
    expect(bodyOf({ ...emptyDraft, stageId: 's' })).toMatchObject({
      ok: false,
      problem: 'noExtension',
    });
    expect(
      bodyOf({ ...emptyDraft, stageId: 's', extensionsText: '.sql', isForEveryType: false }),
    ).toMatchObject({ ok: false, problem: 'noType' });
  });

  it('refuses what is not an extension, naming it', () => {
    expect(bodyOf({ ...emptyDraft, stageId: 's', extensionsText: '.sql, s q-l' })).toEqual({
      ok: false,
      problem: 'invalidExtensions',
      invalid: ['q-l'],
    });
  });

  it('starts from a saved rule as it is', () => {
    const draft = draftOf({
      id: 'r',
      stageId: 'entregue',
      stageName: 'Entregue',
      requirement: { kind: 'attachment_extension', extensions: ['.sql', '.zip'] },
      taskTypes: [{ id: 'banco', name: 'Banco de dados' }],
    });

    expect(draft).toEqual({
      stageId: 'entregue',
      kind: 'attachment_extension',
      requiredText: '',
      extensionsText: '.sql, .zip',
      isForEveryType: false,
      typeIds: ['banco'],
    });
  });
});
