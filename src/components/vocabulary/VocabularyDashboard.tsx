import { useState } from 'react';
import type { CSSProperties, Ref } from 'react';
import { ChartNoAxesColumnIncreasing, ChevronDown, Inbox, LibraryBig, PenLine, Plus, Settings2 } from 'lucide-react';
import { LIBRARIES, cardKey, scopeName, studyStats, taskKey, taskLogs } from '../../lib/vocabularyStudy';
import type { Scope, StudyMode, Vocabulary, VocabularyStudy } from '../../lib/vocabularyStudy';
import { libraryIcons, PaperProgress } from './VocabularyUI';

interface DashboardProps {
  study: VocabularyStudy;
  now: number;
  dueIds: string[];
  newWords: Vocabulary[];
  openLibrary: (scope: Scope) => void;
  openRecords: () => void;
  recordsButtonRef: Ref<HTMLButtonElement>;
  openEditor: () => void;
  openSettings: () => void;
  onStudy: (mode: StudyMode) => void;
}

function StudyCard({ mode, title, remaining, countLabel, completed, total, buttonLabel, onStudy }: {
  mode: StudyMode;
  title: string;
  remaining: number;
  countLabel: string;
  completed: number;
  total: number;
  buttonLabel: string;
  onStudy: (mode: StudyMode) => void;
}) {
  const titleId = `vs-study-${mode}-title`;
  return <section className="vs-study-card" aria-labelledby={titleId}>
    <h2 id={titleId}>{title}</h2>
    <p className="vs-study-count"><b>{remaining}</b><span>{countLabel}</span></p>
    <div className="vs-study-progress">
      <div><span>进度</span><b>{total > 0 ? `${completed} / ${total}` : '—'}</b></div>
      <PaperProgress value={total > 0 ? 100 * completed / total : 0} label={`${title}进度`} />
    </div>
    <button type="button" className="skeuo-btn-orange font-sans text-xs font-semibold" disabled={remaining === 0} onClick={() => onStudy(mode)}>
      {buttonLabel}
    </button>
  </section>;
}

const shelves = ['all', 'uncategorized', 'listening', 'reading', 'speaking'] as const;
const shelfIcons = { ...libraryIcons, all: LibraryBig, uncategorized: Inbox };
const writing = LIBRARIES.slice(3).map(library => library.id);
const writingChildIds = writing.map(library => 'vs-writing-' + library).join(' ');
export function VocabularyDashboard({
  study, now, dueIds, newWords, openLibrary, openRecords, recordsButtonRef, openEditor, openSettings, onStudy,
}: DashboardProps) {
  const [writingOpen, setWritingOpen] = useState(false);
  const stats = studyStats(study, now);
  const due = dueIds.length;
  const hasNew = newWords.length > 0;
  const newQueue = study.tasks[taskKey('all', 'new')]?.queue ?? [];
  const newCardIds = new Set(newWords.map(word => cardKey(word.id)));
  const remainingInNewTask = newQueue.filter(id => newCardIds.has(id)).length;
  const resumingNew = remainingInNewTask > 0;
  const newTotal = hasNew && !resumingNew ? 0 : newQueue.length;
  let newAction = newTotal > 0 ? '本次已完成' : '暂无新词';
  if (hasNew) newAction = resumingNew ? '继续学习' : '开始学习';

  let reviewAction = stats.dailyTotal > 0 ? '今日已完成' : '暂无待复习';
  if (due > 0) {
    const reviewTask = study.tasks[taskKey('all', 'review')];
    const unchecked = new Set(reviewTask?.queue);
    for (const log of reviewTask ? taskLogs(study, reviewTask) : []) unchecked.delete(log.cardId);
    const continuingReview = stats.finished > 0 || dueIds.some(id => unchecked.has(id));
    reviewAction = continuingReview ? '继续复习' : '开始复习';
  }

  const counts = new Map<Scope, number>([['all', study.vocabulary.length]]);
  for (const word of study.vocabulary) {
    const scopes = word.categories.length ? word.categories : ['uncategorized'] as const;
    for (const scope of scopes) counts.set(scope, (counts.get(scope) ?? 0) + 1);
  }
  const writingCount = study.vocabulary.filter(word => word.categories.some(category => writing.includes(category))).length;

  function libraryTile(library: Scope, slot?: number) {
    const Icon = shelfIcons[library];
    const count = counts.get(library) ?? 0;
    return <button className={slot === undefined ? 'vs-library-tile' : 'vs-library-tile vs-writing-child'} key={library}
      id={slot === undefined ? undefined : 'vs-writing-' + library}
      style={slot === undefined ? undefined : { '--vs-slot': slot } as CSSProperties}
      onClick={() => openLibrary(library)} aria-hidden={slot !== undefined && !writingOpen ? true : undefined}
      tabIndex={slot !== undefined && !writingOpen ? -1 : undefined}>
      <Icon size={19} strokeWidth={1.65} /><span>{scopeName(library)}</span><small>{count} 词</small>
    </button>;
  }

  return <>
    <header className="vs-page-head vs-dashboard-head">
      <h1>背单词</h1>
      <div className="vs-actions">
        <button ref={recordsButtonRef} className="vs-btn" onClick={openRecords}><ChartNoAxesColumnIncreasing size={16} />学习记录</button>
        <button className={due || hasNew ? 'vs-btn' : 'vs-btn vs-primary'} onClick={openEditor}><Plus size={16} />添加词汇</button>
        <button className="vs-icon-btn" onClick={openSettings} aria-label="学习设置" title="学习设置"><Settings2 size={17} /></button>
      </div>
    </header>

    <div className="vs-study-grid">
      <StudyCard mode="new" title="学习新词" remaining={newWords.length} countLabel="词待学习"
        completed={newTotal - remainingInNewTask} total={newTotal} buttonLabel={newAction} onStudy={onStudy} />
      <StudyCard mode="review" title="今日复习" remaining={due} countLabel="词待复习"
        completed={stats.finished - stats.repeatedDue} total={stats.dailyTotal} buttonLabel={reviewAction} onStudy={onStudy} />
    </div>

    <section className="vs-library-section" aria-labelledby="vs-library-title">
      <div className="vs-section-line"><h2 id="vs-library-title">我的词库</h2></div>
      <div className="vs-libraries">
        {shelves.map(library => libraryTile(library))}
      </div>
      <div className="vs-libraries vs-writing-row" data-open={writingOpen}>
        <button className="vs-library-tile vs-writing-root" aria-expanded={writingOpen} aria-controls={writingChildIds}
          onClick={() => setWritingOpen(open => !open)}>
          <PenLine size={19} strokeWidth={1.65} />
          <span>写作 <ChevronDown size={13} /></span>
          <small>{writingOpen ? '收起' : writingCount + ' 词'}</small>
        </button>
        {writing.map((library, index) => libraryTile(library, index + 1))}
      </div>
    </section>
  </>;
}
