// Editing and deleting one comment (plan Task W3). Only the author edits (the API answers 403 to
// anyone else); the author or an admin deletes, after saying yes once. A copied comment changes on
// its own side only (A3).
import type { CommentResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { reloadCommentsAndFiles } from './reloadCommentsAndFiles.js';

type Mode = 'reading' | 'editing' | 'confirmingDelete';

export type CommentEditing = {
  mode: Mode;
  setMode(mode: Mode): void;
  draft: string;
  setDraft(draft: string): void;
  save(): void;
  remove(scope?: 'here' | 'both'): void;
  hasCopy: boolean;
  isBusy: boolean;
  problem: string | null;
};

export function useCommentEditing(comment: CommentResponse, taskNumber: number): CommentEditing {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('reading');
  const [draft, setDraft] = useState(comment.body);

  const save = useMutation({
    mutationFn: () => api.updateComment(comment.id, { body: draft }),
    onSuccess: () => {
      setMode('reading');
      reloadCommentsAndFiles(queryClient, [taskNumber], ['comments']);
    },
  });
  const remove = useMutation({
    mutationFn: (scope: 'here' | 'both') => api.deleteComment(comment.id, scope),
    onSuccess: () => {
      // A deleted comment takes its files with it, on both sides of a copy.
      const copySides = comment.copy
        ? [comment.copy.fromTaskNumber, comment.copy.toTaskNumber]
        : [];
      reloadCommentsAndFiles(queryClient, [taskNumber, ...copySides], ['comments', 'files']);
    },
  });
  const failure = save.error ?? remove.error;

  return {
    mode,
    setMode: (next) => {
      if (next === 'editing') setDraft(comment.body);
      setMode(next);
    },
    draft,
    setDraft,
    save: () => {
      if (draft.trim() !== '') save.mutate();
    },
    remove: (scope = 'here') => remove.mutate(scope),
    hasCopy: comment.copy !== null,
    isBusy: save.isPending || remove.isPending,
    problem: failure instanceof ApiError ? failure.message : failure && String(failure),
  };
}

/** The comment's text as a box to change, with Salvar and Cancelar. */
export function CommentEditForm({ editing }: { editing: CommentEditing }) {
  const { t } = useTranslation();
  return (
    <form
      className="comment__edit"
      onSubmit={(event) => {
        event.preventDefault();
        editing.save();
      }}
    >
      <textarea
        className="comment__edit-text"
        aria-label={t('comments.editLabel')}
        value={editing.draft}
        rows={3}
        onChange={(event) => editing.setDraft(event.target.value)}
      />
      <div className="comment__actions">
        <button type="submit" className="button" disabled={editing.isBusy}>
          {t('comments.save')}
        </button>
        <button
          type="button"
          className="button button--ghost"
          onClick={() => editing.setMode('reading')}
        >
          {t('comments.cancel')}
        </button>
      </div>
    </form>
  );
}

/** Editar / Apagar under the comment, or the delete question once Apagar was pressed. */
export function CommentTools({
  editing,
  canEdit,
  canDelete,
}: {
  editing: CommentEditing;
  canEdit: boolean;
  canDelete: boolean;
}) {
  const { t } = useTranslation();
  const problem = editing.problem && (
    <p className="error-text" role="alert">
      {t('taskScreen.saveFailed', { message: editing.problem })}
    </p>
  );

  if (editing.mode === 'confirmingDelete') {
    return (
      <div className="comment__actions">
        <span className="comment__question">
          {t(editing.hasCopy ? 'comments.confirmDeleteCopy' : 'comments.confirmDelete')}
        </span>
        <button
          type="button"
          className="button"
          disabled={editing.isBusy}
          onClick={() => editing.remove('here')}
        >
          {t(editing.hasCopy ? 'comments.deleteHere' : 'comments.delete')}
        </button>
        {editing.hasCopy && (
          <button
            type="button"
            className="button button--outline"
            disabled={editing.isBusy}
            onClick={() => editing.remove('both')}
          >
            {t('comments.deleteBoth')}
          </button>
        )}
        <button
          type="button"
          className="button button--ghost"
          onClick={() => editing.setMode('reading')}
        >
          {t('comments.cancel')}
        </button>
        {problem}
      </div>
    );
  }
  if (editing.mode === 'editing' || (!canEdit && !canDelete)) return problem;
  return (
    <div className="comment__tools">
      {canEdit && (
        <button
          type="button"
          className="link-button"
          aria-label={t('comments.edit')}
          onClick={() => editing.setMode('editing')}
        >
          {t('comments.editShort')}
        </button>
      )}
      {canDelete && (
        <button
          type="button"
          className="link-button"
          aria-label={t('comments.deleteLabel')}
          onClick={() => editing.setMode('confirmingDelete')}
        >
          {t('comments.delete')}
        </button>
      )}
      {problem}
    </div>
  );
}
