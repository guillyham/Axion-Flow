// Files in the new-task form (docs/design/new-task/new-task.html): a drop zone under the
// description ("Arraste arquivos para anexar, ou escolha"), then the files picked so far, each with
// its size and ×. They are sent once the task exists (useSaveNewTask). A file over its type's
// limit is refused here, before anything is sent. Images pasted anywhere in the form join the list
// too (the dialog's paste handler).
import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { formatFileSize, isTooLarge } from '../task/fileSize.js';
import { Close, Paperclip } from './icons.js';

export function NewTaskAttachments({
  files,
  onAdd,
  onRemove,
  onTooLarge,
}: {
  files: readonly File[];
  onAdd: (files: File[]) => void;
  onRemove: (file: File) => void;
  /** A file over its type limit, refused before anything is sent. */
  onTooLarge: (file: File) => void;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const add = (list: FileList | null) => {
    const picked = [...(list ?? [])];
    for (const file of picked.filter((each) => isTooLarge(each.size, each.name, each.type))) {
      onTooLarge(file);
    }
    onAdd(picked.filter((file) => !isTooLarge(file.size, file.name, file.type)));
    // The same file can be picked again after being taken off.
    if (fileInput.current) fileInput.current.value = '';
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    setIsDragging(true);
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsDragging(false);
    add(event.dataTransfer.files);
  };

  return (
    <>
      <div
        className="new-task-drop"
        data-dragging={isDragging || undefined}
        onDragOver={onDragOver}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
      >
        <Paperclip />
        {t('newTask.dropFiles')}{' '}
        <button
          type="button"
          className="link-button"
          aria-label={t('newTask.attach')}
          onClick={() => fileInput.current?.click()}
        >
          {t('newTask.chooseFiles')}
        </button>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          aria-label={t('newTask.attach')}
          onChange={(event) => add(event.target.files)}
        />
      </div>
      <PickedFiles files={files} onRemove={onRemove} />
    </>
  );
}

function PickedFiles({
  files,
  onRemove,
}: {
  files: readonly File[];
  onRemove: (file: File) => void;
}) {
  const { t } = useTranslation();
  if (files.length === 0) return null;
  return (
    <ul className="new-task-files" aria-label={t('newTask.files')}>
      {files.map((file) => (
        <li key={`${file.name}-${file.size}-${file.lastModified}`} className="new-task-files__file">
          <span className="new-task-files__name">{file.name}</span>
          <span className="new-task-files__size">{formatFileSize(file.size)}</span>
          <button
            type="button"
            className="icon-button"
            aria-label={t('newTask.removeFile', { name: file.name })}
            title={t('newTask.removeFile', { name: file.name })}
            onClick={() => onRemove(file)}
          >
            <Close />
          </button>
        </li>
      ))}
    </ul>
  );
}
