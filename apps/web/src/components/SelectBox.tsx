// A native <select> drawn like the prototype's field buttons (b-new2.html): the browser's own
// arrow is hidden and a thin chevron sits at the right. The select keeps its keyboard and its
// accessible name; the chevron is decoration.
import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from './icons.js';

export function SelectBox({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="select-box">
      <select className={`input select-box__select ${className ?? ''}`} {...props} />
      <ChevronDown />
    </span>
  );
}
