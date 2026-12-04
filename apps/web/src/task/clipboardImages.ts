// Capture binary clipboard images without disturbing plain text, links or Markdown pastes.
type ClipboardImagesEvent = {
  defaultPrevented: boolean;
  preventDefault(): void;
  clipboardData: {
    items: ArrayLike<{ kind: string; getAsFile(): File | null }>;
    files: ArrayLike<File>;
  };
};

export function pasteClipboardImages(
  event: ClipboardImagesEvent,
  add: (files: File[]) => void,
): boolean {
  if (event.defaultPrevented) return false;
  const items = Array.from(event.clipboardData.items);
  const itemFiles = items.flatMap((item) => {
    const file = item.kind === 'file' ? item.getAsFile() : null;
    return file?.type.startsWith('image/') ? [file] : [];
  });
  const files =
    itemFiles.length > 0
      ? itemFiles
      : Array.from(event.clipboardData.files).filter((file) => file.type.startsWith('image/'));
  if (files.length === 0) return false;
  event.preventDefault();
  add(files);
  return true;
}
