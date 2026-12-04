// Pasted images stay in the editor. A resize handle changes only their saved display width.
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export function InlineImageView({ node, editor, updateAttributes }: ReactNodeViewProps) {
  const { t } = useTranslation();
  const picture = useRef<HTMLImageElement>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const width = previewWidth ?? node.attrs.width;
  const clamp = (value: number) => Math.round(Math.max(48, Math.min(1600, value)));
  return (
    <NodeViewWrapper
      className="inline-task-image"
      contentEditable={false}
      data-attachment-id={node.attrs.attachmentId ?? undefined}
      style={{ width: width ? `${width}px` : 'fit-content' }}
    >
      <img
        ref={picture}
        src={node.attrs.src}
        alt={node.attrs.alt}
        draggable={false}
        style={{ width: width ? '100%' : undefined }}
      />
      {node.attrs.uploadId && <span role="status">{t('attachments.sending')}</span>}
      {editor.isEditable && !node.attrs.uploadId && (
        <button
          type="button"
          className="inline-task-image__resize"
          aria-label={t('imageComments.resize')}
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
            drag.current = {
              x: event.clientX,
              width: picture.current!.getBoundingClientRect().width,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (drag.current)
              setPreviewWidth(clamp(drag.current.width + event.clientX - drag.current.x));
          }}
          onPointerUp={(event) => {
            if (!drag.current) return;
            const next = clamp(drag.current.width + event.clientX - drag.current.x);
            drag.current = null;
            updateAttributes({ width: next });
            setPreviewWidth(null);
          }}
          onPointerCancel={() => {
            drag.current = null;
            setPreviewWidth(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const current = picture.current!.getBoundingClientRect().width;
            updateAttributes({ width: clamp(current + (event.key === 'ArrowRight' ? 8 : -8)) });
          }}
        />
      )}
    </NodeViewWrapper>
  );
}
