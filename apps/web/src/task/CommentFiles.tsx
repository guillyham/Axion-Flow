// The files of one comment, in the box under its text (task.dc.html): an image shows a preview
// above its download link; every file is its tag, name and size, downloading on a click.
import type { AttachmentResponse } from '@rr/shared';
import { ImagePreview } from './ImagePreview.js';
import { isImageContentType } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { FileLink } from './FileLink.js';

function isImage(file: AttachmentResponse): boolean {
  return file.contentType.startsWith('image/');
}

export function CommentFiles({ files }: { files: readonly AttachmentResponse[] }) {
  const { t } = useTranslation();
  return (
    <ul className="comment__files" aria-label={t('comments.filesOf')}>
      {files.map((file) => (
        <li key={file.id} className="comment__file">
          {isImageContentType(file.contentType) ? (
            <ImagePreview file={file} />
          ) : (
            isImage(file) && (
              // The name is in the link under it; the preview adds no words.
              <img className="comment__preview" src={file.url} alt="" loading="lazy" />
            )
          )}
          <FileLink file={file} />
        </li>
      ))}
    </ul>
  );
}
