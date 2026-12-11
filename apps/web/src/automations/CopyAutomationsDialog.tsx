// Automações › "Copiar de outro quadro…" (user request 2026-11-29): another board's Tarefas
// seguintes and Regras de colunas into this one. The person picks the board (a searchable select,
// SelectField.tsx) and whether to replace this board's rules or add to them; the button says which ("Substituir as regras"), so
// the click is the confirmation. Column rules go to the column of the same name here; the server
// leaves out those with no such column (and, when adding, chain rules for a type this board has
// already), and the dialog then lists what stayed out before closing.
import type { AutomationCopyMode, AutomationCopyReport } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api.js';
import { newestNumberFirst } from '../components/boardOrder.js';
import { SelectField } from '../components/SelectField.js';
import { useModal } from '../components/useModal.js';
import { boardsQuery } from '../queries.js';
import { skippedRuleText } from './columnRuleText.js';

export function CopyAutomationsDialog({
  boardId,
  onCopied,
  onClose,
}: {
  boardId: string;
  /** After a copy that worked, so the rules on screen are read again. */
  onCopied: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const modal = useModal(onClose);
  const headingId = useId();
  const queryClient = useQueryClient();
  const boards = useQuery(boardsQuery);
  const others = newestNumberFirst((boards.data ?? []).filter((board) => board.id !== boardId));
  const [fromBoardId, setFromBoardId] = useState('');
  const [mode, setMode] = useState<AutomationCopyMode>('replace');

  const copy = useMutation({
    mutationFn: () => api.copyAutomations(boardId, { fromBoardId, mode }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['board', boardId] });
      onCopied();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (fromBoardId !== '' && !copy.isPending) copy.mutate();
  };

  return (
    <dialog
      ref={modal.ref}
      className="modal modal--small copy-automations"
      aria-labelledby={headingId}
      onCancel={modal.onCancel}
    >
      {copy.data ? (
        <CopyReport report={copy.data} headingId={headingId} onClose={onClose} />
      ) : (
        <form className="modal__form" onSubmit={submit}>
          <div className="modal__header">
            <h2 className="modal__title" id={headingId}>
              {t('automations.copy.title')}
            </h2>
          </div>
          <div className="modal__body">
            <p className="modal__text">{t('automations.copy.explain')}</p>
            {boards.data && others.length === 0 ? (
              <p className="notice">{t('automations.copy.noOtherBoards')}</p>
            ) : (
              <FromBoardField boards={others} value={fromBoardId} onChange={setFromBoardId} />
            )}
            <ModeField mode={mode} onChange={setMode} />
            {copy.isError && (
              <p className="error-text" role="alert">
                {t('automations.copy.failed', { message: copy.error.message })}
              </p>
            )}
          </div>
          <div className="modal__footer">
            <button type="button" className="button button--ghost" onClick={onClose}>
              {t('automations.copy.cancel')}
            </button>
            <button
              type="submit"
              className={mode === 'replace' ? 'button button--danger' : 'button'}
              disabled={fromBoardId === '' || copy.isPending}
            >
              {mode === 'replace'
                ? t('automations.copy.confirmReplace')
                : t('automations.copy.confirmAdd')}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}

/**
 * The board to copy from. It is the dialog's first field, so the dialog opens with the focus on it
 * (showModal focuses the first control).
 */
function FromBoardField({
  boards,
  value,
  onChange,
}: {
  boards: readonly { id: string; name: string }[];
  value: string;
  onChange: (boardId: string) => void;
}) {
  const { t } = useTranslation();
  const fieldId = useId();
  const label = t('automations.copy.from');
  const choices = boards.map((board) => ({ value: board.id, label: board.name }));
  return (
    <div className="form-field">
      <label htmlFor={fieldId}>{label}</label>
      <SelectField
        id={fieldId}
        label={label}
        value={value}
        choices={choices}
        placeholder={t('automations.copy.pickBoard')}
        onChange={onChange}
      />
    </div>
  );
}

function ModeField({
  mode,
  onChange,
}: {
  mode: AutomationCopyMode;
  onChange: (mode: AutomationCopyMode) => void;
}) {
  const { t } = useTranslation();
  const name = useId();
  return (
    <fieldset className="copy-automations__mode">
      <legend className="form-label">{t('automations.copy.mode')}</legend>
      <label className="check">
        <input
          type="radio"
          name={name}
          checked={mode === 'replace'}
          onChange={() => onChange('replace')}
        />
        {t('automations.copy.replace')}
      </label>
      <label className="check">
        <input type="radio" name={name} checked={mode === 'add'} onChange={() => onChange('add')} />
        {t('automations.copy.add')}
      </label>
    </fieldset>
  );
}

function CopyReport({
  report,
  headingId,
  onClose,
}: {
  report: AutomationCopyReport;
  headingId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="modal__form">
      <div className="modal__header">
        <h2 className="modal__title" id={headingId}>
          {t('automations.copy.title')}
        </h2>
      </div>
      <div className="modal__body" role="status">
        <p className="modal__text">
          {t('automations.copy.done', {
            chain: report.chainRulesCopied,
            columns: report.columnRulesCopied,
          })}
        </p>
        {report.tasksToUpdate > 0 && (
          <p className="modal__text">
            {t('automations.copy.tasksChanged', { count: report.tasksToUpdate })}
          </p>
        )}
        {report.skippedColumnRules.length > 0 && (
          <>
            <p className="modal__text">{t('automations.copy.skippedColumns')}</p>
            <ul className="copy-automations__skipped">
              {report.skippedColumnRules.map((rule) => {
                const line = skippedRuleText(t, rule);
                return <li key={line}>{line}</li>;
              })}
            </ul>
          </>
        )}
        {report.skippedChainRules.length > 0 && (
          <>
            <p className="modal__text">{t('automations.copy.skippedChain')}</p>
            <ul className="copy-automations__skipped">
              {report.skippedChainRules.map((rule) => (
                <li key={rule.triggerTypeName}>{rule.triggerTypeName}</li>
              ))}
            </ul>
          </>
        )}
      </div>
      <div className="modal__footer">
        <button type="button" className="button" autoFocus onClick={onClose}>
          {t('automations.copy.close')}
        </button>
      </div>
    </div>
  );
}
