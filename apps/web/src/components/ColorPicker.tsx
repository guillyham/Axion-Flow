// One compact picker for rich text, types and tags. Only Apply changes the caller's value.
// Native popovers use the top layer, so scrolling forms cannot clip the picker.
import { autoUpdate, computePosition, flip, offset, shift } from '@floating-ui/dom';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { HexColorInput, HexColorPicker } from 'react-colorful';
import { useTranslation } from 'react-i18next';
import { parseCssColor } from '../richText/highlightContrast.js';
import { useOpenPopup } from './openPopups.js';

function PickerPanel({
  value,
  onChange,
  clearLabel,
}: {
  value: string | null;
  onChange: (color: string | null) => void;
  clearLabel: string;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const [color, setColor] = useState('');
  useLayoutEffect(() => {
    const channels = parseCssColor(getComputedStyle(root.current!).color)!;
    setColor(
      '#' +
        channels
          .slice(0, 3)
          .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
          .join(''),
    );
    const labels = [t('colorPicker.saturation'), t('colorPicker.hue')];
    root
      .current!.querySelectorAll('[role="slider"]')
      .forEach((slider, index) => slider.setAttribute('aria-label', labels[index]!));
  }, [t]);
  const apply = () => {
    const channels = parseCssColor(color);
    if (!channels) return;
    onChange(
      '#' +
        channels
          .slice(0, 3)
          .map((channel) => Math.round(channel).toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase(),
    );
  };
  return (
    <div className="color-picker" ref={root} style={{ color: value ?? 'var(--color-person-1)' }}>
      <HexColorPicker color={color} onChange={setColor} />
      <label className="color-picker__hex">
        <span>{t('colorPicker.hex')}</span>
        <HexColorInput
          className="input"
          color={color}
          onChange={setColor}
          prefixed
          alpha={false}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              event.stopPropagation();
              apply();
            }
          }}
        />
      </label>
      <div className="color-picker__actions">
        <button type="button" className="link-button" onClick={() => onChange(null)}>
          {clearLabel}
        </button>
        <button type="button" className="button" onClick={apply}>
          {t('colorPicker.apply')}
        </button>
      </div>
    </div>
  );
}

export function ColorPicker({
  value,
  onChange,
  label,
  clearLabel,
  className,
  children,
}: {
  value: string | null;
  onChange: (color: string | null) => void;
  label: string;
  clearLabel: string;
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useOpenPopup(open, popup);
  useLayoutEffect(() => {
    if (!open) return;
    let active = true;
    const place = () => {
      void computePosition(button.current!, popup.current!, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [offset(6), flip(), shift({ padding: 8 })],
      }).then(({ x, y }) => {
        if (active && popup.current)
          Object.assign(popup.current.style, { left: `${x}px`, top: `${y}px` });
      });
    };
    const cleanup = autoUpdate(button.current!, popup.current!, place);
    return () => {
      active = false;
      cleanup();
    };
  }, [open]);
  const choose = (color: string | null) => {
    onChange(color);
    popup.current?.hidePopover();
  };
  return (
    <>
      <button
        type="button"
        ref={button}
        className={className}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => popup.current?.togglePopover()}
      >
        {children}
      </button>
      <div
        ref={popup}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className="color-picker-popover"
        onToggle={(event) => setOpen(event.newState === 'open')}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            popup.current?.hidePopover();
            button.current?.focus();
          }
        }}
      >
        {open && <PickerPanel value={value} onChange={choose} clearLabel={clearLabel} />}
      </div>
    </>
  );
}
