import { useRef, useState } from 'react';
import { TextInput } from '@/ui/FormPrimitives';

export function CommitNumber({
  value,
  min,
  max,
  disabled,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  return (
    <TextInput
      type="number"
      min={min}
      max={max}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={setDraft}
      onBlur={() => {
        if (!cancelled.current && draft?.trim() && Number.isFinite(Number(draft))) {
          const next = Math.max(min, Math.min(max, Math.round(Number(draft))));
          if (next !== value) onCommit(next);
        }
        cancelled.current = false;
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancelled.current = event.key === 'Escape';
        event.currentTarget.blur();
      }}
    />
  );
}
