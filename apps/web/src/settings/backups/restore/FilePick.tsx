// Where a file is put: dropped on it, or chosen with its button.
import { useId, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';

export function FilePick({
  label,
  hint,
  accept,
  isBusy = false,
  problem,
  onPick,
}: {
  label: string;
  hint: string;
  accept: string;
  isBusy?: boolean;
  /** Why the last file was not taken. */
  problem: string | null;
  onPick: (file: File) => void;
}) {
  const { t } = useTranslation();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);
  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(false);
    const file = event.dataTransfer.files[0];
    if (file && !isBusy) onPick(file);
  };
  return (
    <div className="restore-pick__group">
      <div
        className="restore-pick"
        data-over={isOver}
        onDragOver={(event) => {
          event.preventDefault();
          setIsOver(true);
        }}
        onDragLeave={() => setIsOver(false)}
        onDrop={onDrop}
      >
        <button
          type="button"
          className="button button--outline"
          disabled={isBusy}
          aria-describedby={hintId}
          onClick={() => input.current?.click()}
        >
          {isBusy ? t('settings.backups.restore.reading') : label}
        </button>
        <span className="backup-hint" id={hintId}>
          {hint}
        </span>
        <input
          ref={input}
          type="file"
          accept={accept}
          aria-label={label}
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            // The same file can be chosen again after a problem.
            event.target.value = '';
            if (file) onPick(file);
          }}
        />
      </div>
      {problem !== null && (
        <p className="error-text" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
