// The small badge before a file name (task.dc.html): its extension, "PDF", "PNG", or "ARQ" when
// it has none, coloured by kind as in the prototype (images blue, PDFs red, the rest plain).
// Decorative: the file name next to it says the same.

const LONGEST_TAG = 4;
const IMAGE_TAGS = new Set(['PNG', 'JPG', 'JPEG', 'GIF', 'WEBP', 'SVG']);

export type FileTagKind = 'image' | 'pdf' | 'other';

export function fileTag(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return 'ARQ';
  return fileName.slice(dot + 1, dot + 1 + LONGEST_TAG).toUpperCase();
}

export function fileTagKind(fileName: string): FileTagKind {
  const tag = fileTag(fileName);
  if (IMAGE_TAGS.has(tag)) return 'image';
  return tag === 'PDF' ? 'pdf' : 'other';
}

export function FileTag({ fileName }: { fileName: string }) {
  return (
    <span className="file-tag" data-kind={fileTagKind(fileName)} aria-hidden="true">
      {fileTag(fileName)}
    </span>
  );
}
