import { useEffect, useRef, useState } from 'react';
import type { UpdateStudy } from '../../hooks/useVocabularyStudy';
import { completeVocabularyBatch, parseEntryInput, VOCABULARY_BATCH_SIZE } from '../../lib/vocabularyImport';
import { addWords, EMPTY_FIELDS, LIBRARIES, wordKey } from '../../lib/vocabularyStudy';
import type { Library, Scope, VocabularyFields, VocabularyStudy } from '../../lib/vocabularyStudy';
import type { DeepSeekConfig } from '../../types/ielts';
import { CategoryButtons, PaperProgress, StudyDialog } from './VocabularyUI';

type EntryMode = 'single' | 'bulk';

export function VocabularyEntryDialog({ study, update, scope, aiConfig, close, saved }: {
  study: VocabularyStudy; update: UpdateStudy; scope: Scope; aiConfig: DeepSeekConfig;
  close: () => void; saved: (message: string) => void;
}) {
  const [mode, setMode] = useState<EntryMode>('single');
  const [drafts, setDrafts] = useState({ single: '', bulk: '' });
  const [categories, setCategories] = useState<Library[]>(LIBRARIES.filter(item => item.id === scope).map(item => item.id));
  const [merge, setMerge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(false);
  const running = useRef<AbortController>();
  const completed = useRef(new Map<string, VocabularyFields>());
  useEffect(() => () => running.current?.abort(), []);

  const { entries, count } = parseEntryInput(drafts[mode], mode === 'bulk');
  const known = new Map(study.vocabulary.map(word => [wordKey(word.word), word]));
  const fresh = entries.filter(entry => !known.has(wordKey(entry.word)));
  const duplicateCount = entries.length - fresh.length;
  const canMerge = entries.some(entry => {
    const existing = known.get(wordKey(entry.word));
    return existing && categories.some(category => !existing.categories.includes(category));
  });
  const mergeSelected = canMerge && merge;
  const canSave = fresh.length > 0 || mergeSelected;
  const feedback = [
    mode === 'bulk' ? count + ' 词' : '',
    duplicateCount ? duplicateCount + ' 词已在词库' : '',
    count > entries.length ? '输入中重复 ' + (count - entries.length) + ' 条' : '',
  ].filter(Boolean).join(' · ');

  function resetFeedback() {
    setError('');
    setRetry(false);
  }

  async function save(withAI: boolean) {
    if (running.current || !canSave) return;
    resetFeedback();
    const toRequest = withAI ? fresh.filter(entry => !completed.current.has(wordKey(entry.word))) : [];
    if (toRequest.length && !aiConfig.apiKey.trim()) {
      setError('请先配置 DeepSeek API，或使用手动入库。');
      return;
    }

    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    try {
      if (withAI && fresh.length) setProgress({ done: fresh.length - toRequest.length, total: fresh.length });
      for (let index = 0; index < toRequest.length; index += VOCABULARY_BATCH_SIZE) {
        const batch = toRequest.slice(index, index + VOCABULARY_BATCH_SIZE);
        try {
          const result = await completeVocabularyBatch(batch.map(entry => entry.word), aiConfig, controller.signal);
          for (const [key, details] of result) completed.current.set(key, details);
        } catch {
          break;
        }
        if (controller.signal.aborted) return;
        setProgress({ done: fresh.length - toRequest.length + index + batch.length, total: fresh.length });
      }
      if (controller.signal.aborted) return;

      const ready = fresh.flatMap(entry => {
        const details = withAI ? completed.current.get(wordKey(entry.word)) : EMPTY_FIELDS;
        return details ? [{ ...details, word: entry.word, chineseMeaning: entry.chineseMeaning || details.chineseMeaning }] : [];
      });
      let remaining = withAI ? fresh.filter(entry => !completed.current.has(wordKey(entry.word))) : [];
      let added = 0;
      let updated = 0;
      let skipped = 0;
      await update(current => {
        if (controller.signal.aborted) return current;
        const present = new Map(current.vocabulary.map(word => [wordKey(word.word), word]));
        const duplicates = entries.filter(entry => present.has(wordKey(entry.word)));
        const readyKeys = new Set(ready.map(entry => wordKey(entry.word)));
        const changes = mergeSelected ? duplicates.filter(entry =>
          categories.some(category => !present.get(wordKey(entry.word))?.categories.includes(category))) : [];
        const fields = [...ready, ...changes.filter(entry => !readyKeys.has(wordKey(entry.word)))
          .map(entry => ({ ...EMPTY_FIELDS, ...entry }))];
        const result = addWords(current, fields, categories, mergeSelected);
        remaining = remaining.filter(entry => !present.has(wordKey(entry.word)));
        added = result.added;
        updated = changes.length;
        skipped = duplicates.length - updated;
        return fields.length ? result.study : current;
      });
      if (controller.signal.aborted) return;

      const summary = [
        added > 0 ? '已入库 ' + added + ' 词' : '',
        updated > 0 ? '已为 ' + updated + ' 词添加分类' : '',
        skipped > 0 ? '跳过 ' + skipped + ' 个已有词汇' : '',
      ].filter(Boolean).join(' · ');
      if (!remaining.length) {
        saved(summary || '入库完成');
        return;
      }
      setDrafts(current => ({ ...current, [mode]: remaining.map(entry =>
        entry.word + (entry.chineseMeaning ? '\t' + entry.chineseMeaning : '')).join('\n') }));
      setError([summary, remaining.length + ' 词入库失败，可重试或手动入库。'].filter(Boolean).join(' · '));
      setRetry(true);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setError(reason instanceof Error ? reason.message : '入库失败，请重试。');
      setRetry(withAI);
    } finally {
      running.current = undefined;
      if (!controller.signal.aborted) {
        setBusy(false);
        setProgress(undefined);
      }
    }
  }

  function changeInput(value: string) {
    setDrafts(current => ({ ...current, [mode]: value }));
    resetFeedback();
  }

  return <StudyDialog title="添加词汇" variant="entry" onClose={() => { running.current?.abort(); close(); }}>
    <form className="vs-entry-form" onSubmit={event => { event.preventDefault(); void save(true); }}>
      <div className="vs-entry-switch" role="group" aria-label="录入方式">
        {(['single', 'bulk'] as const).map(value => (
          <button key={value} type="button" aria-pressed={mode === value} disabled={busy} onClick={() => {
            setMode(value);
            setMerge(false);
            resetFeedback();
          }}>{value === 'single' ? '单条录入' : '批量录入'}</button>))}
      </div>
      <div className="vs-entry-field">
        {mode === 'single'
          ? <input className="workspace-search vs-entry-input" type="text" autoFocus spellCheck={false} autoComplete="off" aria-label="单词或短语"
            placeholder="输入单词或短语" value={drafts.single} readOnly={busy} onChange={event => changeInput(event.target.value)} />
          : <textarea className="workspace-search vs-entry-input" autoFocus rows={4} spellCheck={false} aria-label="批量录入词汇"
            placeholder="每行一个单词或短语" value={drafts.bulk} readOnly={busy} onChange={event => changeInput(event.target.value)} />}
        {feedback && <p className="vs-entry-feedback" role="status">{feedback}</p>}
      </div>
      <fieldset className="vs-entry-classify" disabled={busy}>
        <legend className="sr-only">分类</legend>
        <CategoryButtons value={categories} onChange={setCategories} grouped />
        {canMerge && <label className="vs-checkbox">
          <input type="checkbox" checked={merge} onChange={event => setMerge(event.target.checked)} />为已有词汇添加所选分类
        </label>}
      </fieldset>
      <div className="vs-entry-confirm">
        {progress && <div className="vs-entry-progress" role="status">
          <span>{progress.done === progress.total ? '保存中…' : 'AI 入库中'}</span><span>{progress.done} / {progress.total}</span>
          <PaperProgress value={100 * progress.done / progress.total} label="AI 入库进度" />
        </div>}
        {error && <p className="vs-message" role="alert">{error}</p>}
        <div className="vs-entry-actions">
          <button className="vs-btn" type="button" disabled={!canSave || busy} onClick={() => void save(false)}>手动入库</button>
          <button className="vs-btn vs-primary" type="submit" disabled={!canSave || busy}>
            {busy ? '入库中…' : fresh.length === 0 && mergeSelected ? '添加分类' : retry ? '重试 AI 入库' : 'AI 入库'}
          </button>
        </div>
      </div>
    </form>
  </StudyDialog>;
}
