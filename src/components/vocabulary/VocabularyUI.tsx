import { useLayoutEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, ArrowRight, BarChart3, BookOpen, GitBranch, Headphones, Map, MessageCircle, PenLine, X } from 'lucide-react';
import { LIBRARIES } from '../../lib/vocabularyStudy';
import type { Library, StudyMode } from '../../lib/vocabularyStudy';

export const libraryIcons = {
  listening: Headphones, reading: BookOpen, speaking: MessageCircle, charts: BarChart3,
  map: Map, process: GitBranch, task2: PenLine,
};

export const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric' });
export const reviewDate = new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function BackButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className="vs-btn vs-back" onClick={onClick}>
    <ArrowLeft size={16} aria-hidden="true" />返回
  </button>;
}

export function StudyButtons({ hasNew, due, onStudy }: {
  hasNew: boolean; due: number; onStudy: (mode: StudyMode) => void;
}) {
  return <>
    <button className="vs-btn" disabled={!hasNew} onClick={() => onStudy('new')}>学习新词</button>
    <button className="vs-btn vs-primary vs-review-key" disabled={due === 0} onClick={() => onStudy('review')}>
      开始复习<ArrowRight size={16} aria-hidden="true" />
    </button>
  </>;
}

export function PaperProgress({ value, label }: { value: number; label: string }) {
  return <div className="vs-progress" role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100}>
    <span style={{ width: `${Math.min(100, value)}%` }} />
  </div>;
}

export function CategoryButtons({ value, onChange, grouped }: {
  value: Library[]; onChange: (value: Library[]) => void; grouped?: boolean;
}) {
  return <div className={grouped ? 'vs-chips vs-chips-grouped' : 'vs-chips'} role="group" aria-label="词库分类">
    {LIBRARIES.map(({ id, name }) => (
      <button type="button" className="vs-chip" key={id} aria-pressed={value.includes(id)}
        onClick={() => onChange(value.includes(id) ? value.filter(item => item !== id) : [...value, id])}>
        {name}
      </button>
    ))}
  </div>;
}

export function StudyDialog({ title, onClose, children, variant }: {
  title: string; onClose: () => void; children: ReactNode; variant?: 'entry';
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { element?.close(); };
  }, []);
  return <dialog className={variant === 'entry' ? 'vs-dialog vs-entry-dialog' : 'vs-dialog'} ref={dialog} aria-labelledby="vs-dialog-title"
    onCancel={event => { event.preventDefault(); onClose(); }}>
    <header><h2 id="vs-dialog-title" className={variant === 'entry' ? 'sr-only' : undefined}>{title}</h2>
      <button className="vs-icon-btn" type="button" aria-label="关闭" onClick={onClose}><X size={18} /></button></header>
    {children}
  </dialog>;
}

export function speakWord(text: string) {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = 'en-GB';
  const british = speechSynthesis.getVoices().find(voice => voice.lang.toLowerCase() === 'en-gb');
  if (british) utterance.voice = british;
  speechSynthesis.cancel();
  speechSynthesis.speak(utterance);
}
