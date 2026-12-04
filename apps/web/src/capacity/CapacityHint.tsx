// Short planning explanations available by hover, focus or tap; Escape closes only the hint.
import { useTranslation } from 'react-i18next';
import { useFixedMenu } from '../components/PopoverMenu.js';
import { windowArea, type ScreenBox } from '../components/screenPlacement.js';

/** The hint's widest width, and the room it keeps from the edges of the dialog it opens in. */
const HINT_WIDTH = 320;
const DIALOG_INSET = 16;

export function CapacityHint({ label, text }: { label: string; text: string }) {
  const { t } = useTranslation();
  // Inside a dialog the hint stays within the dialog, not only within the window.
  const areaOfDialog = (): ScreenBox => {
    const dialog = hint.root.current?.closest('dialog')?.getBoundingClientRect();
    if (!dialog) return windowArea();
    const screen = windowArea();
    return {
      left: Math.max(dialog.left + DIALOG_INSET, screen.left),
      top: screen.top,
      right: Math.min(dialog.right - DIALOG_INSET, screen.right),
      bottom: screen.bottom,
    };
  };
  const hint = useFixedMenu({ area: areaOfDialog });
  return (
    <div
      className="capacity-hint"
      ref={hint.root}
      onKeyDown={hint.onKeyDown}
      onMouseEnter={() => hint.setOpen(true)}
      onMouseLeave={() => {
        if (!hint.root.current?.contains(document.activeElement)) hint.setOpen(false);
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) hint.setOpen(false);
      }}
    >
      <button
        type="button"
        ref={hint.button}
        aria-label={t('capacity.hintLabel', { label })}
        aria-describedby={hint.open ? hint.menuId : undefined}
        onFocus={() => hint.setOpen(true)}
        onClick={() => hint.setOpen(true)}
      >
        ?
      </button>
      {hint.open && (
        <div
          role="tooltip"
          id={hint.menuId}
          className="capacity-hint__text"
          ref={hint.list}
          style={{ ...hint.placement, width: HINT_WIDTH }}
        >
          {text}
        </div>
      )}
    </div>
  );
}
