import { useState } from 'react';
import { ArrowLeft, ChevronDown, Edit3, Plus, Search, Volume2 } from 'lucide-react';
import { State } from 'ts-fsrs';
import { CARD_STATE_LABELS, STATUS_LABELS, cardKey, changeCategories, inScope, scopeName, wordStatuses } from '../../lib/vocabularyStudy';
import type { Library, Scope, VocabularyStudy, WordStatus } from '../../lib/vocabularyStudy';
import type { UpdateStudy } from '../../hooks/useVocabularyStudy';
import { CategoryButtons, reviewDate, speakWord, StudyDialog } from './VocabularyUI';
import { VocabularyWordEditor } from './VocabularyDialogs';

type Operation = 'add' | 'remove' | 'replace';
const operations: Record<Operation, string> = { add: '添加分类', remove: '移除分类', replace: '重新分类' };
const filters = ['all', 'new', 'learning', 'due', 'stable'] as const;

interface LibraryProps {
  scope: Scope;
  study: VocabularyStudy;
  update: UpdateStudy;
  now: number;
  due: number;
  hasNew: boolean;
  onBack: () => void;
  onLearn: () => void;
  onAdd: () => void;
}

export function VocabularyLibrary({ scope, study, update, now, due, hasNew, onBack, onLearn, onAdd }: LibraryProps) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<WordStatus | 'all'>('all');
  const [bulk, setBulk] = useState(false);
  const [selection, setSelection] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string>();
  const [editing, setEditing] = useState<string>();
  const [batch, setBatch] = useState<Operation>();
  const [batchCategories, setBatchCategories] = useState<Library[]>([]);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const items = study.vocabulary.filter(word => inScope(word, scope));
  const term = query.trim().toLowerCase();
  const visible = items.filter(word =>
    (filter === 'all' || wordStatuses(study.cards[cardKey(word.id)], now).has(filter)) &&
    (!term || [word.word, word.chineseMeaning, word.fullMeaning, word.synonyms].some(value => value.toLowerCase().includes(term))))
    .sort((a, b) => b.createdAt - a.createdAt || a.word.localeCompare(b.word));
  const allSelected = visible.length > 0 && visible.every(word => selection.has(word.id));

  function select(ids: string[], checked: boolean) {
    setSelection(current => {
      const next = new Set(current);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }

  async function apply(ids: ReadonlySet<string>, categories: Library[], operation: Operation) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await update(current => changeCategories(current, ids, categories, operation));
      if (batch) { setBatch(undefined); setSelection(new Set()); }
    } catch (reason) {
      setError((reason as Error).message);
    } finally { setWorking(false); }
  }

  return <>
    <button className="vs-back" onClick={onBack}><ArrowLeft size={17} />背单词</button>
    <header className="vs-page-head vs-library-title">
      <h1>{scopeName(scope)} <small>{items.length} 词</small></h1>
      <div className="vs-actions">
        <button className="vs-btn" onClick={onAdd}><Plus size={16} />添加词汇</button>
        <button className="vs-btn vs-primary" disabled={!due && !hasNew} onClick={onLearn}>{due ? '开始复习' : '学习新词'}</button>
      </div>
    </header>
    <section aria-label="词汇列表" className="vs-list-panel">
      <div className="vs-table-tools">
        <label className="vs-search"><Search size={15} /><input value={query} onChange={event => setQuery(event.target.value)}
          aria-label="搜索词汇" placeholder="搜索词汇" type="search" /></label>
        <div className="vs-table-find">
          <select aria-label="记忆状态" value={filter} onChange={event => setFilter(event.target.value as WordStatus | 'all')}>
            {filters.map(item => <option value={item} key={item}>{item === 'all' ? '全部状态' : STATUS_LABELS[item]}</option>)}
          </select>
          {items.length > 0 && <button className="vs-link" aria-pressed={bulk} onClick={() => {
            setBulk(!bulk);
            setSelection(new Set());
          }}>{bulk ? '结束批量分类' : '批量分类'}</button>}
        </div>
      </div>
      {bulk && <div className="vs-batch-bar">
        <label className="vs-checkbox"><input type="checkbox" disabled={!visible.length} checked={allSelected}
          onChange={event => select(visible.map(word => word.id), event.target.checked)} />选中当前词汇</label>
        {selection.size > 0 && <>
          <b>已选 {selection.size} 词</b>
          {(Object.entries(operations) as [Operation, string][]).map(([key, label]) => <button className="vs-btn" key={key}
            onClick={() => { setError(''); setBatch(key); setBatchCategories([]); }}>{label}</button>)}
        </>}
      </div>}
      {error && !batch && <p className="vs-message" role="alert">{error}</p>}
      {!visible.length ? <p className="vs-empty">{items.length ? '没有匹配的词汇' : '这个词库还没有词汇'}</p> :
        <ul className="vs-word-list">
          {visible.map(word => {
            const active = expanded === word.id;
            const card = study.cards[cardKey(word.id)]?.fsrs;
            const statuses = wordStatuses(study.cards[cardKey(word.id)], now);
            const fields = [
              ['完整释义', word.fullMeaning !== word.chineseMeaning ? word.fullMeaning : ''],
              ['搭配', word.collocations], ['同义表达', word.synonyms], ['例句', word.exampleSentence],
              ['例句译文', word.exampleTranslation], ['英文释义', word.englishDefinition], ['笔记', word.notes],
            ].filter(([, value]) => value);
            return <li key={word.id}>
              <div className="vs-word-row">
                {bulk && <input type="checkbox" aria-label={'选中 ' + word.word} checked={selection.has(word.id)}
                  onChange={event => select([word.id], event.target.checked)} />}
                <button className="vs-word-toggle" aria-expanded={active} onClick={() => {
                  setEditing(undefined);
                  setExpanded(active ? undefined : word.id);
                }}>
                  <strong className="font-serif" lang="en">{word.word}</strong>
                  {word.chineseMeaning && <span>{word.chineseMeaning}</span>}
                  <ChevronDown size={16} />
                </button>
              </div>
              {active && <div className="vs-word-details">{editing === word.id
                ? <VocabularyWordEditor word={word} update={update}
                  close={() => setEditing(current => current === word.id ? undefined : current)} />
                : <>
                <div className="vs-word-meta">
                  <span>{[word.phonetic, word.partOfSpeech].filter(Boolean).join(' · ')}</span>
                  <div className="vs-actions">
                    <button className="vs-icon-btn" aria-label={'朗读 ' + word.word} onClick={() => speakWord(word.word)}><Volume2 size={16} /></button>
                    <button className="vs-btn" onClick={() => setEditing(word.id)}><Edit3 size={15} />编辑</button>
                  </div>
                </div>
                {fields.length > 0 && <dl className="vs-answer-details">{fields.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>}
                <fieldset><legend>分类</legend><CategoryButtons value={word.categories} onChange={categories => {
                  void apply(new Set([word.id]), categories, 'replace');
                }} /></fieldset>
                <p className="vs-muted">{statuses.has('due') ? '待复习' : CARD_STATE_LABELS[card?.state ?? State.New]}
                  {card && card.state !== State.New && <> · 下次复习 <time dateTime={new Date(card.due).toISOString()}>{reviewDate.format(card.due)}</time></>}
                </p>
                </>}</div>}
            </li>;
          })}
        </ul>}
    </section>
    {batch && <StudyDialog title={operations[batch]} onClose={() => setBatch(undefined)}>
      <p className="vs-dialog-intro">{batch === 'replace' ? '将覆盖所选词条的原有分类。留空会移除全部分类。' : '选择要' + (batch === 'add' ? '添加' : '移除') + '的分类。'}</p>
      <CategoryButtons value={batchCategories} onChange={setBatchCategories} />
      {error && <p className="vs-message" role="alert">{error}</p>}
      <div className="vs-dialog-footer"><button className="vs-btn" onClick={() => setBatch(undefined)}>取消</button>
        <button className="vs-btn vs-primary" disabled={working || (batch !== 'replace' && !batchCategories.length)}
          onClick={() => void apply(selection, batchCategories, batch)}>{batch === 'replace' ? '确认覆盖分类' : '应用分类'}</button></div>
    </StudyDialog>}
  </>;
}
