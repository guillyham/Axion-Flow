// Writing a comment (plan Task W3; task.dc.html): the text with @ mentions, files (each uploaded
// as soon as it is picked, sent with the comment as `attachmentIds`), and, on a follow-up task,
// "Adicionar comentário à tarefa principal #N" (`alsoOnMain`, spec §22): the comment and its
// files go onto the chain's main task too.
import type { TaskResponse } from '@rr/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, ApiError } from '../api.js';
import { Close, Paperclip, Send } from '../components/icons.js';
import { formatFileSize } from './fileSize.js';
import { FileTag } from './FileTag.js';
import { MentionInput } from './MentionInput.js';
import { mentionedIds, type MentionedPerson } from './mentions.js';
import { useUploads } from './useUploads.js';
import { pasteClipboardImages } from './clipboardImages.js';
import { reloadCommentsAndFiles } from './reloadCommentsAndFiles.js';
import { Toggle } from '../components/Toggle.js';

type Props = { task: TaskResponse; people: readonly MentionedPerson[] };

/** The chain's main task, when this is a follow-up. */
function mainTaskNumber(task: TaskResponse): number | null {
  return task.chain.main?.number ?? null;
}

export function CommentForm({ task, people }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [body, setBody] = useState('');
  const [mentioned, setMentioned] = useState<MentionedPerson[]>([]);
  const [alsoOnMain, setAlsoOnMain] = useState(false);
  const uploads = useUploads(task.number, { keepSent: true });
  const mainNumber = mainTaskNumber(task);

  const send = useMutation({
    mutationFn: () =>
      api.createComment(task.number, {
        body,
        mentions: mentionedIds(body, mentioned),
        alsoOnMain: alsoOnMain && mainNumber !== null,
        attachmentIds: uploads.items.flatMap((item) =>
          item.attachment ? [item.attachment.id] : [],
        ),
      }),
    onSuccess: () => {
      const copiedTo = alsoOnMain && mainNumber !== null ? [mainNumber] : [];
      setBody('');
      setMentioned([]);
      setAlsoOnMain(false);
      uploads.clear();
      // This task's comments and files (and the main task's, for a copy); the echo brings the rest.
      reloadCommentsAndFiles(queryClient, [task.number, ...copiedTo], ['comments', 'files']);
    },
  });

  const hasContent = body.trim() !== '' || uploads.items.some((item) => item.attachment !== null);
  const canSend = hasContent && !uploads.isSending && !send.isPending;
  const submit = () => {
    if (canSend) send.mutate();
  };
  const sendProblem =
    send.error instanceof ApiError ? send.error.message : send.error && String(send.error);

  return (
    <form
      className="comment-form"
      data-unsaved={hasContent || uploads.isSending}
      onPasteCapture={(event) => pasteClipboardImages(event, uploads.add)}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="comment-form__box">
        <MentionInput
          className="comment-form__text"
          label={t('comments.write')}
          placeholder={t('comments.placeholder')}
          value={body}
          onChange={setBody}
          onMention={(person) => setMentioned((current) => [...current, person])}
          onSubmit={submit}
          people={people}
        />
        {uploads.items.length > 0 && (
          <ul className="comment-form__files" aria-label={t('comments.files')}>
            {uploads.items.map((item) => (
              <li key={item.localId} className="file-chip">
                <FileTag fileName={item.fileName} />
                <span className="file-chip__name">{item.fileName}</span>
                <span className="file-chip__size">
                  {item.attachment ? formatFileSize(item.sizeBytes) : t('attachments.sending')}
                </span>
                <button
                  type="button"
                  className="file-chip__remove"
                  aria-label={t('comments.removeFile', { name: item.fileName })}
                  title={t('comments.removeFile', { name: item.fileName })}
                  onClick={() => uploads.remove(item.localId)}
                >
                  <Close />
                </button>
              </li>
            ))}
          </ul>
        )}
        {/* Inside the box at its right edge (the user's choice, 2026-12-03): 📎 on top, Enviar
            under it. */}
        <div className="comment-form__actions">
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            aria-label={t('comments.pickFiles')}
            onChange={(event) => {
              uploads.add(event.target.files ?? []);
              event.target.value = '';
            }}
          />
          <button
            type="button"
            className="comment-form__attach"
            aria-label={t('comments.attach')}
            title={t('comments.attachHint')}
            onClick={() => fileInput.current?.click()}
          >
            <Paperclip />
          </button>
          <button
            type="submit"
            className="button comment-form__send"
            disabled={!canSend}
            aria-label={t('comments.send')}
          >
            {t('comments.sendShort')}
            <Send />
          </button>
        </div>
      </div>
      {/* Under the box, only on a follow-up: also post the comment on the main task. */}
      {mainNumber !== null && (
        <Toggle className="comment-form__copy" checked={alsoOnMain} onChange={setAlsoOnMain}>
          {t('comments.alsoOnMain', { number: mainNumber })}
          <span className="comment-form__copy-hint"> · {t('comments.alsoOnMainHint')}</span>
        </Toggle>
      )}
      {uploads.problem && (
        <p className="error-text" role="alert">
          {uploads.problem}
        </p>
      )}
      {sendProblem && (
        <p className="error-text" role="alert">
          {t('comments.sendFailed', { message: sendProblem })}
        </p>
      )}
    </form>
  );
}
