import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { STATUS_LABELS } from '../../lib/vocabularyStudy';
import type { WordStatus } from '../../lib/vocabularyStudy';

type Filter = WordStatus | 'all';
const options: readonly Filter[] = ['all', 'new', 'learning', 'due', 'stable'];
const labels = { all: '全部状态', ...STATUS_LABELS };

export function VocabularyStatusFilter({ value, onChange }: { value: Filter; onChange: (filter: Filter) => void }) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<Filter | null>(null);
  const open = highlight !== null;

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setHighlight(null);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);

  function choose(option: Filter) {
    onChange(option);
    setHighlight(null);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const index = Math.max(0, Math.min(options.length - 1, options.indexOf(highlight ?? value) + step));
        setHighlight(open ? options[index] : value);
        break;
      }
      case 'Home': setHighlight(options[0]); break;
      case 'End': setHighlight(options[options.length - 1]); break;
      case 'Enter':
      case ' ':
        if (highlight !== null) choose(highlight);
        else setHighlight(value);
        break;
      case 'Escape':
        if (!open) return;
        setHighlight(null);
        break;
      case 'Tab':
        if (highlight !== null) choose(highlight);
        return;
      default: return;
    }
    event.preventDefault();
  }

  return <div className="vs-select" ref={root}>
    <button type="button" role="combobox" aria-label={'记忆状态，' + labels[value]}
      aria-expanded={open} aria-controls={listId} aria-activedescendant={open ? listId + '-' + highlight : undefined}
      className="vs-btn vs-select-trigger" onClick={() => setHighlight(open ? null : value)}
      onKeyDown={navigate} onBlur={() => setHighlight(null)}>
      {labels[value]}<ChevronDown size={15} aria-hidden="true" />
    </button>
    <ul id={listId} role="listbox" aria-label="记忆状态" aria-hidden={!open} className="vs-dropdown"
      onPointerDown={event => event.preventDefault()}>
      {options.map(option => <li key={option} id={listId + '-' + option} role="option" aria-selected={value === option}
        data-highlighted={highlight === option} onPointerMove={() => setHighlight(option)} onClick={() => choose(option)}>
        {labels[option]}{value === option && <Check size={15} aria-hidden="true" />}
      </li>)}
    </ul>
  </div>;
}
