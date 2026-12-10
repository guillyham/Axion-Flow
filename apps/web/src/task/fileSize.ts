// File sizes and the shared type limit, checked before uploading or creating a local preview.
import { attachmentLimitBytes } from '@rr/shared';

const KB = 1024;
const MB = 1024 * 1024;
const GB = 1024 * MB;
const megabytes = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });

export function formatFileSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / KB)} KB`;
  if (bytes < GB) return `${megabytes.format(bytes / MB)} MB`;
  return `${megabytes.format(bytes / GB)} GB`;
}

export function isTooLarge(bytes: number, fileName = '', contentType = ''): boolean {
  return bytes > attachmentLimitBytes(fileName, contentType);
}

export function fileLimitLabel(file: Pick<File, 'name' | 'type'>): string {
  return formatFileSize(attachmentLimitBytes(file.name, file.type));
}
