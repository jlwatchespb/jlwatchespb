'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

const Section = createContext({ active: true, reveal: () => {} });

export function useRecordSection() {
  return useContext(Section);
}

export function RecordTabs({ sections, initial = 0 }: { sections: { label: string; content: ReactNode }[]; initial?: number }) {
  const [active, setActive] = useState(initial);
  return (
    <>
      <div className="mb-4 flex gap-1 border-b border-white/10">
        {sections.map(({ label }, i) => (
          <button
            type="button"
            key={label}
            aria-pressed={i === active}
            className="min-h-11 border-b-2 border-transparent px-3 text-sm font-semibold text-slate-400 aria-pressed:border-white aria-pressed:text-white"
            onClick={() => setActive(i)}
          >
            {label}
          </button>
        ))}
      </div>
      {sections.map(({ label, content }, i) => (
        <div
          key={label}
          hidden={active !== i}
          onInvalidCapture={(e) => {
            e.preventDefault();
            const field = e.target as HTMLInputElement;
            if (field.form?.querySelector('input:invalid, textarea:invalid') !== field) return;
            setActive(i);
            requestAnimationFrame(() => field.focus());
          }}
        >
          <Section.Provider value={{ active: i === active, reveal: () => setActive(i) }}>{content}</Section.Provider>
        </div>
      ))}
    </>
  );
}
