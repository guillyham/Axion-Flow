// The open history assistant: the Axion Flow mark, as a small floating button, that flies out of the top-bar mark (its
// dock, brand/TopBarBrand.tsx), can be dragged to any window edge (mouse, touch or arrow keys), and
// the chat panel beside it. Closing it (the bubble, the close button or Esc) flies the bubble back
// into the mark and returns focus there. The panel keeps focus inside it while open.
import { useEffect, useId, useRef, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LogoMark } from '../brand/Logo.js';
import { Close } from '../components/icons.js';
import { AskConversation } from '../search/AskConversation.js';
import { useAssistant } from './AssistantProvider.js';
import { AskForm } from './AskForm.js';
import { BUBBLE_SIZE, panelPlacement } from './bubblePosition.js';
import { useBubbleDrag, type DragFrame } from './useBubbleDrag.js';
import { useDockFlight } from './useDockFlight.js';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled])';

/** Tab and Shift+Tab wrap around inside the panel instead of leaving it. */
function keepFocusInside(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'Tab') return;
  const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function AssistantBubble({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const assistant = useAssistant();
  const { isOpen, setOpen, dock } = assistant;
  const panelId = useId();
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const flight = useDockFlight(isOpen, dock, BUBBLE_SIZE);

  // The panel mounts a frame after opening (useDockFlight), so focus waits for it.
  const isShown = isOpen && flight.isVisible;
  useEffect(() => {
    if (isShown) panel.current?.querySelector<HTMLElement>('textarea')?.focus();
  }, [isShown]);

  // A new question scrolls into view; reading back up is left alone until the next one.
  const turnCount = assistant.turns.length;
  useEffect(() => {
    const list = conversation.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turnCount, isShown]);

  const close = () => {
    setOpen(false);
    dock.current?.focus();
  };
  // During a drag the panel slides with the button by a transform and keeps its size: changing
  // its size would lay out the whole conversation again on every frame.
  const movePanel = ({ point, origin, place, viewport }: DragFrame) => {
    const from = panelPlacement(place, origin, BUBBLE_SIZE, viewport);
    const to = panelPlacement(place, point, BUBBLE_SIZE, viewport);
    panel.current?.style.setProperty(
      'transform',
      `translate(${to.left - from.left}px, ${to.top - from.top}px)`,
    );
  };
  const releasePanel = () => panel.current?.style.removeProperty('transform');
  const drag = useBubbleDrag(userId, BUBBLE_SIZE, {
    onClick: close,
    onDragFrame: movePanel,
    onDragEnd: releasePanel,
  });
  // Esc is heard on the document: focus can leave the panel's controls (a button that just
  // became disabled drops it on the page), and Esc must still close the panel.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      dock.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [isOpen, setOpen, dock]);
  const clearConversation = () => {
    assistant.clear();
    panel.current?.querySelector<HTMLElement>('textarea')?.focus();
  };

  if (!flight.isVisible) return null;
  const placement = panelPlacement(drag.place, drag.point, BUBBLE_SIZE, drag.viewport);
  const bubbleAt = flight.dockedAt ?? drag.point;
  return (
    <>
      <button
        ref={drag.bubble}
        type="button"
        className={[
          'assistant-bubble',
          drag.isDragging ? 'assistant-bubble--dragging' : '',
          flight.dockedAt ? 'assistant-bubble--docked' : '',
        ].join(' ')}
        style={{ left: bubbleAt.x, top: bubbleAt.y, width: BUBBLE_SIZE, height: BUBBLE_SIZE }}
        aria-label={t('assistant.bubble')}
        aria-description={t('assistant.moveHint')}
        aria-expanded={isOpen}
        aria-controls={isOpen ? panelId : undefined}
        data-edge={drag.place.edge}
        {...drag.handlers}
      >
        <LogoMark className="assistant-bubble__mark" />
      </button>
      {isOpen && (
        <div
          ref={panel}
          id={panelId}
          className={
            drag.isDragging ? 'assistant-panel assistant-panel--moving' : 'assistant-panel'
          }
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          style={placement}
          onKeyDown={keepFocusInside}
        >
          <header className="assistant-panel__header">
            <h2 id={titleId}>{t('assistant.title')}</h2>
            <button
              type="button"
              className="assistant-panel__clear"
              disabled={assistant.turns.length === 0}
              onClick={clearConversation}
            >
              {t('assistant.clear')}
            </button>
            <button
              type="button"
              className="assistant-panel__close"
              aria-label={t('assistant.close')}
              onClick={close}
            >
              <Close />
            </button>
          </header>
          <div ref={conversation} className="assistant-panel__conversation" aria-live="polite">
            {assistant.turns.length === 0 && <p className="ask-history__hint">{t('ask.hint')}</p>}
            <AskConversation
              turns={assistant.turns}
              onAnswered={assistant.recordTopic}
              onFollowUp={assistant.ask}
              onAskAlone={assistant.askAlone}
            />
          </div>
          <AskForm onAsk={assistant.ask} />
        </div>
      )}
    </>
  );
}
