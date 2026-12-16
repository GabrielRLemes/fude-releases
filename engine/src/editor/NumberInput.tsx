import { useState } from 'react';

/** numero que so vale ao sair do campo ou no Enter, ja dentro dos limites */
export function NumberInput({ value, onChange, f, label, disabled }: { value: unknown; onChange: (v: number) => void; f: { min?: number; max?: number; step?: number }; label?: string; disabled?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      aria-label={label}
      disabled={disabled}
      value={text ?? String(value ?? 0)}
      min={f.min}
      max={f.max}
      step={f.step ?? 1}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text === null) return;
        const n = Number(text);
        if (Number.isFinite(n)) onChange(Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n)));
        setText(null);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}
