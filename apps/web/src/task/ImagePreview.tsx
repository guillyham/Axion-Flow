// A small preview of an image file. It opens nothing: downloads use the file link beside it.
import type { AttachmentResponse } from '@rr/shared';

export function ImagePreview({ file }: { file: AttachmentResponse }) {
  return <img className="task-image-preview" src={file.url} alt={file.fileName} loading="lazy" />;
}
