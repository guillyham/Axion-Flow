// Anexos (spec §21; task.dc.html): every file of the task, newest first, those sent with a
// comment too (they stay on the comment as well). Files are added with the picker or by dropping
// them on the box; each shows as "enviando…" until the server has it. Each file can be downloaded;
// its uploader or the Administrador (P.O.) profile can delete it, after saying yes once.
import type { AttachmentResponse, TaskResponse } from '@rr/shared';
import { isImageContentType } from '@rr/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import type { Me } from '../api.js';
import { api } from '../api.js';
import { Download, Paperclip } from '../components/icons.js';
import { taskAttachmentsQuery } from '../queries.js';
import { formatFileSize } from './fileSize.js';
import { FileTag } from './FileTag.js';
import { useUploads, type Upload } from './useUploads.js';
import { useWhenText } from './useWhenText.js';
import { pasteClipboardImages } from './clipboardImages.js';
import { ImagePreview } from './ImagePreview.js';
import { reloadCommentsAndFiles } from './reloadCommentsAndFiles.js';

type Props = { task: TaskResponse; me: Me; onShowComments: () => void };

export function Attachments({ task, me, onShowComments }: Props) {
  const { t } = useTranslation();
  const files = useQuery(taskAttachmentsQuery(task.number));
  const uploads = useUploads(task.number, { keepSent: false });
  const isEmpty = files.data?.length === 0 && uploads.items.length === 0;

  return (
    <div
      className="attachments"
      onPasteCapture={(event) => {
        if (task.canEdit) pasteClipboardImages(event, uploads.add);
      }}
    >
      {task.canEdit && (
        <>
          <DropZone onFiles={uploads.add} />
          <p className="attachments__note">{t('attachments.note')}</p>
        </>
      )}
      {uploads.problem && (
        <p className="error-text" role="alert">
          {uploads.problem}
        </p>
      )}
      {files.isPending && <LoadingPlaceholder rows={2} />}
      {files.isError && (
        <p className="error-text" role="alert">
          {t('app.error')}
        </p>
      )}
      {isEmpty && <p className="notice">{t('attachments.none')}</p>}
      {!isEmpty && files.data && (
        <ul className="attachments__list" aria-label={t('attachments.list')}>
          {uploads.items.map((upload) => (
            <SendingRow key={upload.localId} upload={upload} />
          ))}
          {files.data.map((file) => (
            <FileRow
              key={file.id}
              file={file}
              taskNumber={task.number}
              canDelete={
                task.canEdit && (file.uploadedBy.id === me.id || me.profile.isAdministrator)
              }
              onShowComments={onShowComments}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

/** "Arraste arquivos aqui ou escolha no computador". */
function DropZone({ onFiles }: { onFiles: (files: Iterable<File>) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [isOver, setIsOver] = useState(false);

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setIsOver(false);
    onFiles(event.dataTransfer.files);
  };

  return (
    <div
      className={isOver ? 'drop-zone drop-zone--over' : 'drop-zone'}
      onDragOver={(event) => {
        event.preventDefault();
        setIsOver(true);
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={onDrop}
    >
      <Paperclip />
      {t('attachments.drop')}
      <button type="button" className="link-button" onClick={() => input.current?.click()}>
        {t('attachments.pick')}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label={t('attachments.pickFiles')}
        onChange={(event) => {
          onFiles(event.target.files ?? []);
          event.target.value = '';
        }}
      />
    </div>
  );
}

function SendingRow({ upload }: { upload: Upload }) {
  const { t } = useTranslation();
  return (
    <li className="attachment" aria-busy="true">
      <FileTag fileName={upload.fileName} />
      <div className="attachment__text">
        <div className="attachment__name">{upload.fileName}</div>
        <div className="attachment__meta">
          {formatFileSize(upload.sizeBytes)} · {t('attachments.sending')}
        </div>
      </div>
    </li>
  );
}

function FileRow({
  file,
  taskNumber,
  canDelete,
  onShowComments,
}: {
  file: AttachmentResponse;
  taskNumber: number;
  canDelete: boolean;
  onShowComments: () => void;
}) {
  const { t } = useTranslation();
  const whenText = useWhenText('file');
  const queryClient = useQueryClient();
  const [isConfirming, setIsConfirming] = useState(false);
  const remove = useMutation({
    mutationFn: () => api.deleteAttachment(file.id),
    // The files, and the comment that carried it, of this task.
    onSettled: () => reloadCommentsAndFiles(queryClient, [taskNumber], ['files', 'comments']),
  });
  const origin = file.commentId
    ? t('attachments.fromComment', { name: file.uploadedBy.name })
    : t('attachments.uploadedBy', { name: file.uploadedBy.name });

  return (
    <li className="attachment">
      {isImageContentType(file.contentType) ? (
        <ImagePreview file={file} />
      ) : (
        <FileTag fileName={file.fileName} />
      )}
      <div className="attachment__text">
        <div className="attachment__name">{file.fileName}</div>
        <div className="attachment__meta">
          {formatFileSize(file.sizeBytes)} · {origin},{' '}
          <time dateTime={file.createdAt}>{whenText(file.createdAt)}</time>
        </div>
      </div>
      {isConfirming ? (
        <div className="attachment__confirm">
          <span>{t('attachments.confirmDelete')}</span>
          <button
            type="button"
            className="button"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {t('attachments.delete')}
          </button>
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setIsConfirming(false)}
          >
            {t('comments.cancel')}
          </button>
        </div>
      ) : (
        <>
          {file.commentId && (
            <button type="button" className="link-button" onClick={onShowComments}>
              {t('attachments.showComment')}
            </button>
          )}
          <a
            className="attachment__button"
            href={file.url}
            download={file.fileName}
            aria-label={t('attachments.download', { name: file.fileName })}
            title={t('attachments.download', { name: file.fileName })}
          >
            <Download />
          </a>
          {canDelete && (
            <button
              type="button"
              className="link-button"
              aria-label={t('attachments.deleteLabel', { name: file.fileName })}
              onClick={() => setIsConfirming(true)}
            >
              {t('attachments.delete')}
            </button>
          )}
        </>
      )}
    </li>
  );
}
