import React from 'react';
import { api } from '../api/client';
import { useApi } from '../hooks/useApi';
import { ChoiceChips } from './ui';
import type { Paged, User } from '../api/types';

/** Admin-only staff selector (chips). */
export function StaffPicker({ value, onChange, label = 'Assigned staff', allowAll }: { value: string | null; onChange: (id: string) => void; label?: string; allowAll?: boolean }) {
  const { data } = useApi(() => api.get<Paged<User>>('/staff', { role: 'STAFF', active: 'true', limit: 100 }), [], { reloadOnFocus: false });
  const opts = (data?.items ?? []).map((u) => ({ value: u._id, label: u.name }));
  return <ChoiceChips label={label} value={value ?? ''} onChange={onChange} options={allowAll ? [{ value: '', label: 'All staff' }, ...opts] : opts} scroll />;
}
