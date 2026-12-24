import React, { useEffect, useRef } from 'react';
import { todayISO } from '../utils/format';
import { colors, radius } from '../theme';

/** Web admin panel: the browser's own date picker (<input type="date">). */
export default function DatePickerDialog({ value, minimumDate, onDone }: { value: Date; minimumDate?: Date; onDone: (iso: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const finish = (iso: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(iso);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    try {
      el.showPicker?.();
    } catch {
      // older browsers: the focused input is still usable
    }
  }, []);
  return React.createElement('input', {
    ref,
    type: 'date',
    defaultValue: todayISO(value),
    min: minimumDate ? todayISO(minimumDate) : undefined,
    onChange: (e: { target: HTMLInputElement }) => {
      if (e.target.value) finish(e.target.value);
    },
    onBlur: () => finish(null),
    onKeyDown: (e: { key: string }) => {
      if (e.key === 'Escape') finish(null);
    },
    style: { marginTop: 6, padding: 8, fontSize: 15, border: `1px solid ${colors.border}`, borderRadius: radius.md, color: colors.text },
  });
}
