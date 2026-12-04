// One file of a comment, as a download link: its tag, name and size (task.dc.html). The server
// sends it as an attachment, so the browser saves it rather than opening it.
import type { AttachmentResponse } from '@rr/shared';
import { useTranslation } from 'react-i18next';
import { formatFileSize } from './fileSize.js';
import { FileTag } from './FileTag.js';

export function FileLink({ file }: { file: AttachmentResponse }) {
  const { t } = useTranslation();
  return (
    <a
      className="file-chip file-chip--link"
      href={file.url}
      download={file.fileName}
      aria-label={t('attachments.download', { name: file.fileName })}
    >
      <FileTag fileName={file.fileName} />
      <span className="file-chip__name">{file.fileName}</span>
      <span className="file-chip__size">{formatFileSize(file.sizeBytes)}</span>
    </a>
  );
}
