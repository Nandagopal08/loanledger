import React from 'react';
import DateTimePicker from '@react-native-community/datetimepicker';
import { todayISO } from '../utils/format';

/** Android date dialog. Calls onDone with YYYY-MM-DD, or null if cancelled. Web: DatePickerDialog.web.tsx. */
export default function DatePickerDialog({ value, minimumDate, onDone }: { value: Date; minimumDate?: Date; onDone: (iso: string | null) => void }) {
  return (
    <DateTimePicker
      value={value}
      mode="date"
      minimumDate={minimumDate}
      onChange={(e, d) => onDone(e.type === 'set' && d ? todayISO(d) : null)}
    />
  );
}
