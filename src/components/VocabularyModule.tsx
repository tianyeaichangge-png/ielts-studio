import { useEffect, useRef, useState } from 'react';
import { dayStart, dueCards, newCandidates, nextCard, startTask, taskKey } from '../lib/vocabularyStudy';
import type { Scope, StudyMode, VocabularyStudy } from '../lib/vocabularyStudy';
import type { DeepSeekConfig } from '../types/ielts';
import type { UpdateStudy } from '../hooks/useVocabularyStudy';
import { VocabularyDashboard } from './vocabulary/VocabularyDashboard';
import { VocabularyLibrary } from './vocabulary/VocabularyLibrary';
import { VocabularyRecords } from './vocabulary/VocabularyRecords';
import { VocabularySettings } from './vocabulary/VocabularyDialogs';
import { VocabularyEntryDialog } from './vocabulary/VocabularyEntryDialog';
import { VocabularySession } from './vocabulary/VocabularySession';

type Page = { type: 'home' } | { type: 'records' } | { type: 'library'; scope: Scope };
type View = Page | { type: 'session'; task: string; back: Page };
type Dialog = { type: 'entry'; scope: Scope } | { type: 'settings' };

function useStudyClock(cards: VocabularyStudy['cards'] | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    function tick() { setNow(Date.now()); }
    let next = Math.min(now + 15_000, dayStart(now, 1));
    for (const card of Object.values(cards ?? {})) {
      if (card.fsrs.reps && card.fsrs.due > now) next = Math.min(next, card.fsrs.due);
    }
    const timer = window.setTimeout(tick, Math.max(10, next - Date.now()));
    window.addEventListener('focus', tick);
    return () => { clearTimeout(timer); window.removeEventListener('focus', tick); };
  }, [now, cards]);
  return now;
}

export function VocabularyModule({ study, update, error, aiConfig }: {
  study?: VocabularyStudy; update: UpdateStudy; error: string; aiConfig: DeepSeekConfig;
}) {
  const [view, setView] = useState<View>({ type: 'home' });
  const [dialog, setDialog] = useState<Dialog>();
  const [message, setMessage] = useState('');
  const [actionError, setActionError] = useState('');
  const recordsButton = useRef<HTMLButtonElement>(null);
  const previousView = useRef<View['type']>('home');
  const now = useStudyClock(study?.cards);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
    if (view.type === 'home' && previousView.current === 'records') recordsButton.current?.focus({ preventScroll: true });
    previousView.current = view.type;
  }, [view]);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(''), 4200);
    return () => clearTimeout(timer);
  }, [message]);

  if (!study) return <div className="vocab-studio"><div className="vs-empty" role={error ? 'alert' : 'status'}>
    {error || '正在读取词库…'}
  </div></div>;

  const loaded = study;
  const base = view.type === 'session' ? view.back : view;
  const scope = view.type === 'session' ? loaded.tasks[view.task]?.scope ?? 'all' : base.type === 'library' ? base.scope : 'all';
  const activeTask = view.type === 'session' ? loaded.tasks[view.task] : undefined;

  async function openStudy(mode: StudyMode) {
    setActionError('');
    try {
      let key = taskKey(scope, mode);
      const next = await update(current => {
        const time = Date.now();
        const priority = dueCards(current, scope, time).length ? 'review' : mode;
        key = taskKey(scope, priority);
        return startTask(current, scope, priority, time);
      });
      const task = next.tasks[key];
      if (task && nextCard(next, task, Date.now())) {
        setMessage('');
        setView({ type: 'session', task: key, back: base });
      }
    } catch (reason) { setActionError((reason as Error).message); }
  }

  const due = dueCards(loaded, scope, now).length;
  const hasNew = newCandidates(loaded, scope).length > 0;
  const home = () => setView({ type: 'home' });
  const close = () => setDialog(undefined);
  const openAdd = () => setDialog({ type: 'entry', scope });
  return <div className="vocab-studio">
    {actionError && <p className="vs-message" role="alert">{actionError}</p>}
    {view.type === 'library' ? <VocabularyLibrary key={view.scope} scope={view.scope} study={loaded} update={update} now={now}
      due={due} hasNew={hasNew} onBack={home} onLearn={() => void openStudy('new')} onAdd={openAdd} />
      : view.type === 'records' ? <VocabularyRecords study={loaded} now={now} onBack={home} />
      : view.type === 'session' && activeTask ? <VocabularySession key={activeTask.id} study={loaded} task={activeTask} update={update}
        now={now} exit={() => setView(view.back)} home={home} continueReview={() => void openStudy('review')} startNew={() => void openStudy('new')} />
        : <VocabularyDashboard study={loaded} now={now} due={due} hasNew={hasNew} openLibrary={target => {
          setMessage('');
          setView({ type: 'library', scope: target });
        }}
          recordsButtonRef={recordsButton} openRecords={() => {
            setMessage('');
            setView({ type: 'records' });
          }}
          openEditor={openAdd} openSettings={() => setDialog({ type: 'settings' })} onLearn={() => void openStudy('new')} />}
    {dialog?.type === 'entry' && <VocabularyEntryDialog study={loaded} scope={dialog.scope} update={update} aiConfig={aiConfig}
      close={close} saved={text => { setMessage(text); close(); }} />}
    {dialog?.type === 'settings' && <VocabularySettings study={loaded} update={update} close={close} />}
    {message && <div className="vs-toast" role="status">{message}</div>}
  </div>;
}
