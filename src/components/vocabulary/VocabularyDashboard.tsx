import { useState } from 'react';
import type { CSSProperties, Ref } from 'react';
import { ArrowRight, ChartNoAxesColumnIncreasing, ChevronDown, Inbox, LibraryBig, PenLine, Plus, Settings2 } from 'lucide-react';
import { LIBRARIES, nextCard, pendingStep, scopeName, studyStats, taskKey } from '../../lib/vocabularyStudy';
import type { Scope, VocabularyStudy } from '../../lib/vocabularyStudy';
import { libraryIcons, PaperProgress } from './VocabularyUI';

interface DashboardProps {
  study: VocabularyStudy;
  now: number;
  due: number;
  hasNew: boolean;
  openLibrary: (scope: Scope) => void;
  openRecords: () => void;
  recordsButtonRef: Ref<HTMLButtonElement>;
  openEditor: () => void;
  openSettings: () => void;
  onLearn: () => void;
}

const shelves = ['all', 'uncategorized', 'listening', 'reading', 'speaking'] as const;
const shelfIcons = { ...libraryIcons, all: LibraryBig, uncategorized: Inbox };
const writing = LIBRARIES.slice(3).map(library => library.id);
const writingChildIds = writing.map(library => 'vs-writing-' + library).join(' ');
export function VocabularyDashboard({
  study, now, due, hasNew, openLibrary, openRecords, recordsButtonRef, openEditor, openSettings, onLearn,
}: DashboardProps) {
  const [writingOpen, setWritingOpen] = useState(false);
  const stats = studyStats(study, now);
  const counts = new Map<Scope, number>([['all', study.vocabulary.length]]);
  for (const word of study.vocabulary) {
    const scopes = word.categories.length ? word.categories : ['uncategorized'] as const;
    for (const scope of scopes) counts.set(scope, (counts.get(scope) ?? 0) + 1);
  }
  const writingCount = study.vocabulary.filter(word => word.categories.some(category => writing.includes(category))).length;
  const reviewTask = study.tasks[taskKey('all', 'review')];
  const newTask = study.tasks[taskKey('all', 'new')];
  let learnLabel = study.vocabulary.length ? '今日已完成' : '暂无词汇';
  if (due) learnLabel = stats.finished || (reviewTask && nextCard(study, reviewTask, now)) ? '继续复习' : '开始复习';
  else if (hasNew) learnLabel = newTask && nextCard(study, newTask, now) ? '继续学习' : '学习新词';
  else if (pendingStep(study, 'all', now) !== undefined) learnLabel = '稍后复习';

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

    <section className="vs-today" aria-labelledby="vs-today-title">
      <h2 id="vs-today-title" className="sr-only">今日学习</h2>
      <p className="vs-today-count"><b>{due}</b><span>词待复习</span></p>
      {due > 0 && <div className="vs-today-progress">
        <div><span>复习进度</span><b>{stats.finished} / {stats.dailyTotal}</b></div>
        <PaperProgress value={stats.dailyTotal ? 100 * stats.finished / stats.dailyTotal : 0} label="今日复习进度" />
      </div>}
      <button className="vs-btn vs-primary vs-learn-key" disabled={!due && !hasNew} onClick={onLearn}>
        {learnLabel}{(due > 0 || hasNew) && <ArrowRight size={16} />}
      </button>
    </section>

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
