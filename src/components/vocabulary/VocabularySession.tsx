import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Clock3, RotateCcw, Volume2 } from 'lucide-react';
import type { Grade, IPreview, RecordLogItem } from 'ts-fsrs';
import {
  GRADES, canUndoRating, dueCards, intervalLabel, newCandidates, nextCard, pendingStep, saveRating, scheduler,
  summarize, taskLogs, undoRating,
} from '../../lib/vocabularyStudy';
import type { MemoryCard, StudyTask, Vocabulary, VocabularyStudy } from '../../lib/vocabularyStudy';
import type { UpdateStudy } from '../../hooks/useVocabularyStudy';
import { PaperProgress, speakWord } from './VocabularyUI';

function completionSound() {
  try {
    const audio = new AudioContext();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(520, audio.currentTime);
    oscillator.frequency.setValueAtTime(660, audio.currentTime + 0.11);
    gain.gain.setValueAtTime(0.045, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.25);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.26);
    oscillator.onended = () => { void audio.close().catch(() => undefined); };
  } catch { /* The summary stays available if audio is unavailable. */ }
}

interface SessionProps {
  study: VocabularyStudy;
  task: StudyTask;
  update: UpdateStudy;
  now: number;
  exit: () => void;
  home: () => void;
  continueReview: () => void;
  startNew: () => void;
}

export function VocabularySession({ study, task, update, now, exit, home, continueReview, startNew }: SessionProps) {
  const logs = taskLogs(study, task);
  const summary = summarize(logs);
  const [pinned, setPinned] = useState<string>();
  const previous = study.logs[study.logs.length - 1];
  const canUndo = canUndoRating(study, task);
  const [undoing, setUndoing] = useState(false);
  const [undoError, setUndoError] = useState('');
  const cardId = nextCard(study, task, now, pinned);
  const card = cardId ? study.cards[cardId] : undefined;
  const word = card ? study.vocabulary.find(item => item.id === card.wordId) : undefined;
  const progress = Math.round(100 * summary.completed / task.queue.length);

  // A newly due short step must not replace the card the learner is already answering.
  useEffect(() => {
    if (pinned !== cardId) setPinned(cardId);
  }, [pinned, cardId]);

  async function undo() {
    if (!canUndo || undoing) return;
    setUndoing(true);
    setUndoError('');
    try {
      await update(current => undoRating(current, task));
      setPinned(previous.cardId);
    } catch (error) { setUndoError((error as Error).message); }
    finally { setUndoing(false); }
  }

  async function applyRating(id: string, before: MemoryCard['fsrs'], result: RecordLogItem, durationMs: number) {
    const ratedAt = Date.now();
    let finished = false;
    await update(current => {
      const next = saveRating(current, task, id, before, result, ratedAt, durationMs);
      finished = !nextCard(next, task, ratedAt);
      return next;
    });
    setPinned(undefined);
    if (finished && study.settings.sound) completionSound();
  }

  const waiting = pendingStep(study, task.scope, now);
  const due = dueCards(study, task.scope, now).length;
  return <div className="vs-session">
    <div className="vs-session-head">
      <button className="vs-back" onClick={exit}><ArrowLeft size={17} />退出学习</button>
      <div><strong>{task.mode === 'new' ? '学习新词' : '复习'}</strong></div>
      <b>{summary.completed} / {task.queue.length}</b>
    </div>
    <PaperProgress value={progress} label="本次学习进度" />
    {undoError && <p className="vs-message" role="alert">{undoError}</p>}
    {card && word && cardId ? <PracticeCard key={`${task.revision}|${cardId}|${card.fsrs.reps}|${card.fsrs.last_review}`}
      card={card} word={word} settings={study.settings}
      remaining={task.queue.length - summary.completed}
      grade={(result, durationMs) => applyRating(cardId, card.fsrs, result, durationMs)}
      refreshCard={() => setPinned(undefined)} />
      : <SessionSummary summary={summary} now={now} waiting={waiting} due={due} hasNew={newCandidates(study, task.scope).length > 0}
        home={home} startNew={startNew} continueReview={continueReview} />}
    <div className="vs-session-footer">
      {canUndo && <button className="vs-link" disabled={undoing} onClick={() => void undo()}><RotateCcw size={14} />撤销上次评分</button>}
    </div>
  </div>;
}

function PracticeCard({ card, word, settings, remaining, grade, refreshCard }: {
  card: MemoryCard; word: Vocabulary; settings: VocabularyStudy['settings']; remaining: number;
  grade: (result: RecordLogItem, duration: number) => Promise<void>; refreshCard: () => void;
}) {
  const [reveal, setReveal] = useState<{ time: number; options: IPreview }>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const activeTime = useRef(0);
  const activeSince = useRef<number | undefined>(document.hidden ? undefined : performance.now());
  const guard = useRef(false);
  const model = useMemo(() => scheduler(settings), [settings]);
  const focusTarget = useRef<HTMLDivElement>(null);
  const displayAnswer = useCallback(() => {
    if (reveal) return;
    const time = Date.now();
    setReveal({ time, options: model.repeat(card.fsrs, time) });
  }, [card, model, reveal]);

  const score = useCallback(async (rating: Grade) => {
    if (!reveal || guard.current) return;
    guard.current = true;
    setSaving(true);
    setError('');
    try {
      const duration = activeTime.current + (activeSince.current === undefined ? 0 : performance.now() - activeSince.current);
      await grade(reveal.options[rating], Math.round(duration));
    } catch (reason) {
      setReveal(undefined);
      setError((reason as Error).message);
      refreshCard();
    } finally {
      guard.current = false;
      setSaving(false);
    }
  }, [grade, refreshCard, reveal]);

  useEffect(() => {
    function visibility() {
      if (document.hidden && activeSince.current !== undefined) {
        activeTime.current += performance.now() - activeSince.current;
        activeSince.current = undefined;
      } else if (!document.hidden && activeSince.current === undefined) activeSince.current = performance.now();
    }
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  useEffect(() => {
    focusTarget.current?.focus({ preventScroll: true });
  }, [reveal]);
  useEffect(() => {
    if (settings.autoplay) speakWord(word.word);
    return () => window.speechSynthesis?.cancel();
  }, [settings.autoplay, word.word]);
  useEffect(() => {
    if (!settings.shortcuts) return;
    function keypress(event: KeyboardEvent) {
      if (event.repeat || event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        document.querySelector('.vs-dialog[open]')) return;
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return;
      if (event.code === 'Space' && !reveal) {
        if (event.target instanceof Element && event.target.closest('button, a')) return;
        event.preventDefault();
        displayAnswer();
      }
      if (reveal && /^[1-4]$/.test(event.key)) {
        event.preventDefault();
        void score(GRADES[Number(event.key) - 1].rating);
      }
    }
    window.addEventListener('keydown', keypress);
    return () => window.removeEventListener('keydown', keypress);
  }, [settings.shortcuts, reveal, displayAnswer, score]);

  const data: [string, string][] = [
    ['常见搭配', word.collocations], ['同义表达', word.synonyms], ['例句', word.exampleSentence],
    ['译文', word.exampleTranslation], ['英文释义', word.englishDefinition], ['笔记', word.notes],
  ];
  return <>
    <div className="vs-stack" data-stack={remaining >= 3 ? 'three' : remaining === 2 ? 'two' : 'one'}>
      <article className="vs-study-paper" aria-label={reveal ? '卡片答案' : '主动回忆'}>
        <div className="vs-card-face" key={reveal ? 'back' : 'front'} ref={focusTarget} tabIndex={-1}>
          <div className={reveal ? 'vs-card-result' : 'vs-card-prompt'}>
            <div className="vs-answer-word"><h1 className="font-serif" lang="en">{word.word}</h1>
              <button className="vs-icon-btn" aria-label="播放发音" onClick={() => speakWord(word.word)}><Volume2 size={17} /></button></div>
            {(word.phonetic || (reveal && word.partOfSpeech)) && <p className="vs-phonetic font-ipa">
              {[word.phonetic, reveal ? word.partOfSpeech : ''].filter(Boolean).join(' · ')}
            </p>}
            {reveal && <>
              {word.chineseMeaning && <p className="vs-answer-meaning">{word.chineseMeaning}</p>}
              {word.fullMeaning && word.fullMeaning !== word.chineseMeaning && <p className="vs-full-meaning">{word.fullMeaning}</p>}
              {!word.chineseMeaning && !word.fullMeaning && !word.englishDefinition && <p className="vs-full-meaning">尚未填写释义</p>}
              {data.some(([, value]) => value) && <dl className="vs-answer-details">{data.filter(([, value]) => value).map(([label, value]) =>
              <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
            </>}
          </div>
        </div>
      </article>
    </div>
    {error && <p className="vs-message" role="alert">{error}</p>}
    <div className="vs-practice-controls">
      {!reveal ? <button className="vs-btn vs-primary vs-reveal" onClick={displayAnswer}>显示答案{settings.shortcuts && <kbd>Space</kbd>}</button>
        : <div className="vs-rating-grid" role="group" aria-label="记忆评分">{GRADES.map(item => {
          const due = reveal.options[item.rating].card.due.getTime();
          return <button className="vs-rating" key={item.rating} disabled={saving} onClick={() => void score(item.rating)}
            title={item.description} data-rating={item.rating}>
            <span>{item.name}{settings.shortcuts && <kbd>{item.rating}</kbd>}</span>
            <small>{intervalLabel(due - reveal.time)}</small>
          </button>;
        })}</div>}
    </div>
  </>;
}

function SessionSummary({ summary, now, waiting, due, hasNew, home, startNew, continueReview }: {
  summary: ReturnType<typeof summarize>; now: number; waiting?: number; due: number; hasNew: boolean;
  home: () => void; startNew: () => void; continueReview: () => void;
}) {
  return <section className="vs-summary" aria-labelledby="vs-summary-title">
    <div className="vs-summary-head"><span className="vs-summary-check"><Check size={24} strokeWidth={1.8} /></span>
      <div><h1 id="vs-summary-title">本次学习完成</h1><p>完成 {summary.completed} 词
        {summary.completed > 0 && <> · 首次回忆成功率 {Math.round(100 * summary.firstSuccess / summary.completed)}%</>}
      </p></div>
    </div>
    {waiting !== undefined && <p className="vs-wait-inline"><Clock3 size={15} />下一词约 {intervalLabel(waiting - now)}后到期</p>}
    <div className="vs-actions">
      <button className={`vs-btn${due || hasNew ? '' : ' vs-primary'}`} onClick={home}>返回首页</button>
      {due > 0 && <button className="vs-btn vs-primary" onClick={continueReview}>继续复习<ArrowRight size={16} /></button>}
      {due === 0 && hasNew && <button className="vs-btn vs-primary" onClick={startNew}>学习新词<ArrowRight size={16} /></button>}
    </div>
  </section>;
}
