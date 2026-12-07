import React from 'react';
import { Chip, ChipRow } from './Bits';

// One choice from a few: pill chips sharing the row (iOS v7: navy when
// chosen; Android: Material choice chips, left-aligned).
export default function SegmentedControl<T extends string>({ options, value, onChange }: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <ChipRow>
      {options.map((o) => <Chip key={o.value} label={o.label} selected={o.value === value} onPress={() => onChange(o.value)} />)}
    </ChipRow>
  );
}
