// The new-task form's left column, what the task is (docs/design/new-task/new-task.html): the
// title, large and without a box or label, with the urgent flag beside it; the chips (Tipo,
// Projeto, tags, Seguidor); the description editor, where images can be pasted; and the files.
import type { TaskTypeResponse } from '@rr/shared';
import type { RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { RichTextEditor } from '../richText/RichTextEditor.js';
import type { InlineImageSource } from '../richText/InlineImageNode.js';
import { Flag } from './icons.js';
import { NewTaskAttachments } from './NewTaskAttachments.js';
import { NewTaskChips } from './NewTaskChips.js';
import type { NewTaskForm } from './newTaskForm.js';

export function NewTaskWrite({
  form,
  types,
  titleInput,
  onChange,
  onTypeChange,
  files,
  onFilesChange,
  onTooLarge,
  onUploadImage,
  onImagesPendingChange,
}: {
  form: NewTaskForm;
  types: readonly TaskTypeResponse[];
  titleInput: RefObject<HTMLInputElement | null>;
  onChange: (changes: Partial<NewTaskForm>) => void;
  onTypeChange: (typeId: string) => void;
  files: readonly File[];
  onFilesChange: (files: File[]) => void;
  onTooLarge: (file: File) => void;
  /** An image pasted into the description, kept as a draft until the task exists. */
  onUploadImage: (file: File) => Promise<InlineImageSource>;
  onImagesPendingChange: (isPending: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="new-task__write">
      <div className="new-task__title-line">
        <input
          ref={titleInput}
          className="new-task__title"
          aria-label={t('newTask.title')}
          placeholder={t('newTask.titlePlaceholder')}
          required
          maxLength={500}
          value={form.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
        <button
          type="button"
          className="new-task__flag"
          aria-label={t('newTask.urgent')}
          title={t('newTask.urgent')}
          aria-pressed={form.isUrgent}
          onClick={() => onChange({ isUrgent: !form.isUrgent })}
        >
          <Flag filled={form.isUrgent} size={16} />
        </button>
      </div>
      <NewTaskChips form={form} types={types} onChange={onChange} onTypeChange={onTypeChange} />
      <RichTextEditor
        className="new-task__description"
        label={t('newTask.description')}
        placeholder={t('newTask.descriptionPlaceholder')}
        value={form.description}
        onChange={(description) => onChange({ description })}
        boardId={form.boardId}
        onUploadImage={onUploadImage}
        onImagesPendingChange={onImagesPendingChange}
      />
      <NewTaskAttachments
        files={files}
        onAdd={(added) => onFilesChange([...files, ...added])}
        onRemove={(file) => onFilesChange(files.filter((picked) => picked !== file))}
        onTooLarge={onTooLarge}
      />
    </div>
  );
}
