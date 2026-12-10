// Comentários (spec §21; task.dc.html): only what people write, oldest first, as a chat; the
// person's own comments on the left, everyone else's on the right, each with the author's avatar.
// Each shows its files (an image with a preview) and "Também em Anexos", and, when it went across
// a chain (§22), where else it is: "Também na #N (principal)" on the follow-up, "Da #M (Teste)" on
// the main task. The author edits and deletes their own; the Administrador (P.O.) profile may delete anyone's.
import type { AttachmentResponse, CommentResponse, TaskResponse } from '@rr/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { LoadingPlaceholder } from '../components/LoadingPlaceholder.js';
import type { Me } from '../api.js';
import { ChainLink, Paperclip } from '../components/icons.js';
import { taskAttachmentsQuery, taskCommentsQuery } from '../queries.js';
import { ImagePreview } from './ImagePreview.js';
import { Avatar } from './Avatar.js';
import { CommentFiles } from './CommentFiles.js';
import { CommentForm } from './CommentForm.js';
import { CommentEditForm, CommentTools, useCommentEditing } from './CommentTools.js';
import type { MentionedPerson } from './mentions.js';
import { useWhenText } from './useWhenText.js';

type Props = { task: TaskResponse; me: Me; people: readonly MentionedPerson[] };

export function Comments({ task, me, people }: Props) {
  const { t } = useTranslation();
  const comments = useQuery(taskCommentsQuery(task.number));
  const files = useQuery(taskAttachmentsQuery(task.number));
  const fileById = new Map((files.data ?? []).map((file) => [file.id, file]));

  return (
    <div className="comments">
      <div className="comments__scroll">
        <div className="comments__inner">
          <p className="comments__note">{t('comments.note')}</p>
          {comments.isPending && <LoadingPlaceholder rows={3} />}
          {comments.isError && (
            <p className="error-text" role="alert">
              {t('app.error')}
            </p>
          )}
          {comments.data?.length === 0 && <p className="notice">{t('comments.none')}</p>}
          {comments.data && comments.data.length > 0 && (
            <ol className="comments__list">
              {comments.data.map((comment) => (
                <li key={comment.id} className="comments__item">
                  <Comment
                    comment={comment}
                    task={task}
                    me={me}
                    image={
                      comment.imageAnchor
                        ? fileById.get(comment.imageAnchor.attachmentId)
                        : undefined
                    }
                  />
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      <CommentForm task={task} people={people} />
    </div>
  );
}

/** "Também na #N (principal)" on the follow-up's side, "Da #M (Teste)" on the main task's side. */
function CopyBadge({
  copy,
  task,
}: {
  copy: NonNullable<CommentResponse['copy']>;
  task: TaskResponse;
}) {
  const { t } = useTranslation();
  const isOnMain = copy.toTaskNumber === task.number;
  const followup = task.chain.followups.find((item) => item.task?.number === copy.fromTaskNumber);
  let label = t('comments.copiedToMain', { number: copy.toTaskNumber });
  if (isOnMain && followup) {
    label = t('comments.copiedFrom', { number: copy.fromTaskNumber, type: followup.typeName });
  } else if (isOnMain) {
    label = t('comments.copiedFromNoType', { number: copy.fromTaskNumber });
  }
  return (
    <span className="comment__badge comment__badge--copy">
      <ChainLink />
      {label}
    </span>
  );
}

function Comment({
  comment,
  task,
  me,
  image,
}: {
  comment: CommentResponse;
  task: TaskResponse;
  me: Me;
  image: AttachmentResponse | undefined;
}) {
  const { t } = useTranslation();
  const editing = useCommentEditing(comment, task.number);
  const whenText = useWhenText('comment');
  const isOwn = comment.author.id === me.id;
  const hasFiles = comment.attachments.length > 0;

  return (
    <article
      className={isOwn ? 'comment comment--own' : 'comment'}
      aria-label={t('comments.by', { name: comment.author.name })}
    >
      <Avatar personId={comment.author.id} name={comment.author.name} size="comment" />
      <div className="comment__content">
        <div className="comment__head">
          <strong className="comment__author">{comment.author.name}</strong>
          <time className="comment__when" dateTime={comment.createdAt}>
            {whenText(comment.createdAt)}
          </time>
          {comment.editedAt && <span className="comment__when">{t('comments.edited')}</span>}
        </div>
        {editing.mode === 'editing' ? (
          <CommentEditForm editing={editing} />
        ) : (
          <div className="comment__body">{comment.body}</div>
        )}
        {comment.imageAnchor &&
          (image ? (
            <ImagePreview file={image} />
          ) : (
            <p className="image-comments__hint">{t('imageComments.unavailable')}</p>
          ))}
        {hasFiles && <CommentFiles files={comment.attachments} />}
        {(hasFiles || comment.copy) && (
          <div className="comment__badges">
            {hasFiles && (
              <span className="comment__badge" title={t('comments.alsoInFilesHint')}>
                <Paperclip />
                {t('comments.alsoInFiles')}
              </span>
            )}
            {comment.copy && <CopyBadge copy={comment.copy} task={task} />}
          </div>
        )}
        <CommentTools
          editing={editing}
          canEdit={isOwn}
          canDelete={isOwn || me.profile.isAdministrator}
        />
      </div>
    </article>
  );
}
