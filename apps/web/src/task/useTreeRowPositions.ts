// Expanded history rows change height; measure the actual rows to keep tree lanes attached.
import { useLayoutEffect, useRef, useState } from 'react';

export function useTreeRowPositions(keys: string[], headerHeight: number) {
  const ref = useRef<HTMLOListElement>(null);
  const rowKey = keys.join('|');
  const [measured, setMeasured] = useState({ key: '', centres: [] as number[], height: 0 });
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list) return;
    const measure = () => {
      const centres = [...list.children].map(
        (row) => (row as HTMLElement).offsetTop + headerHeight / 2,
      );
      const height = list.offsetHeight;
      setMeasured((previous) =>
        previous.key === rowKey &&
        previous.height === height &&
        previous.centres.every((centre, index) => centre === centres[index])
          ? previous
          : { key: rowKey, centres, height },
      );
    };
    const observer = new ResizeObserver(measure);
    for (const row of list.children) observer.observe(row);
    measure();
    return () => observer.disconnect();
  }, [rowKey, headerHeight]);
  return {
    ref,
    centres:
      measured.key === rowKey
        ? measured.centres
        : keys.map((_, index) => index * headerHeight + headerHeight / 2),
    height: measured.key === rowKey ? measured.height : keys.length * headerHeight,
  };
}
