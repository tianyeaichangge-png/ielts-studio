import { createEmptyCard, fsrs, Rating, State } from 'ts-fsrs';
import type { Card, Grade, RecordLogItem, ReviewLog as FsrsLog } from 'ts-fsrs';
import type { VocabularyCard } from '../types/ielts';

export const LIBRARIES = [
  { id: 'listening', name: '听力', english: 'Listening' },
  { id: 'reading', name: '阅读', english: 'Reading' },
  { id: 'speaking', name: '口语', english: 'Speaking' },
  { id: 'charts', name: '数据图', english: 'Data Charts' },
  { id: 'map', name: '地图', english: 'Map' },
  { id: 'process', name: '流程图', english: 'Process' },
  { id: 'task2', name: '大作文', english: 'Task 2' },
] as const;

export type Library = typeof LIBRARIES[number]['id'];
export type Scope = Library | 'all' | 'uncategorized';
export type StudyMode = 'new' | 'review';
export type WordStatus = 'new' | 'learning' | 'due' | 'stable';

export const GRADES = [
  { rating: Rating.Again, name: '忘记', description: '完全没想起来，或回答有误' },
  { rating: Rating.Hard, name: '困难', description: '想起来了，过程比较困难' },
  { rating: Rating.Good, name: '记得', description: '正常想起正确答案' },
  { rating: Rating.Easy, name: '简单', description: '毫不费力地想起答案' },
] as const;

export const STATUS_LABELS: Record<WordStatus, string> = {
  new: '未学习', learning: '学习中', due: '待复习', stable: '稳定记忆',
};
export const CARD_STATE_LABELS = {
  [State.New]: '未学习', [State.Learning]: '学习中', [State.Review]: '长期复习', [State.Relearning]: '重新学习',
};

export interface VocabularyFields {
  word: string;
  chineseMeaning: string;
  fullMeaning: string;
  englishDefinition: string;
  phonetic: string;
  partOfSpeech: string;
  collocations: string;
  synonyms: string;
  exampleSentence: string;
  exampleTranslation: string;
  notes: string;
}

export interface Vocabulary extends VocabularyFields {
  id: string;
  categories: Library[];
  createdAt: number;
  legacy?: Record<string, unknown>[];
}

type StoredCard = Omit<Card, 'due' | 'last_review'> & { due: number; last_review?: number };

export interface MemoryCard {
  wordId: string;
  fsrs: StoredCard;
}

export interface ReviewLog {
  id: string;
  sessionId: string;
  cardId: string;
  ratedAt: number;
  durationMs: number;
  before: StoredCard;
  after: StoredCard;
  fsrs: Omit<FsrsLog, 'review' | 'due'> & { review: number; due: number };
  sourceCardId?: string;
  archived?: boolean;
}

export interface StudySettings {
  retention: number;
  autoplay: boolean;
  sound: boolean;
  shortcuts: boolean;
}

export interface StudyTask {
  id: string;
  scope: Scope;
  mode: StudyMode;
  queue: string[];
  revision: number;
}

export interface VocabularyStudy {
  version: 3;
  vocabulary: Vocabulary[];
  cards: Record<string, MemoryCard>;
  logs: ReviewLog[];
  settings: StudySettings;
  tasks: Record<string, StudyTask>;
}

export const DEFAULT_SETTINGS: StudySettings = {
  retention: 0.9, autoplay: false, sound: false, shortcuts: true,
};

export const EMPTY_FIELDS: VocabularyFields = {
  word: '', chineseMeaning: '', fullMeaning: '', englishDefinition: '', phonetic: '',
  partOfSpeech: '', collocations: '', synonyms: '', exampleSentence: '', exampleTranslation: '', notes: '',
};

export const STABLE_DAYS = 21;
export const emptyStudy = (): VocabularyStudy => ({
  version: 3, vocabulary: [], cards: {}, logs: [], settings: { ...DEFAULT_SETTINGS }, tasks: {},
});

export const wordKey = (word: string) => word.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export const cardKey = (wordId: string) => `word:${wordId}`;
export const taskKey = (scope: Scope, mode: StudyMode) => `${scope}|${mode}`;
export const scopeName = (scope: Scope) =>
  LIBRARIES.find(item => item.id === scope)?.name ?? (scope === 'all' ? '全部词汇' : '未分类');

export const inScope = (word: Vocabulary, scope: Scope) =>
  scope === 'all' || (scope === 'uncategorized' ? word.categories.length === 0 : word.categories.includes(scope));

export function changeCategories(
  study: VocabularyStudy, ids: ReadonlySet<string>, categories: Library[], operation: 'add' | 'remove' | 'replace',
): VocabularyStudy {
  return {
    ...study,
    vocabulary: study.vocabulary.map(word => {
      if (!ids.has(word.id)) return word;
      if (operation === 'replace') return { ...word, categories: [...categories] };
      const next = LIBRARIES.map(item => item.id).filter(category => operation === 'add'
        ? categories.includes(category) || word.categories.includes(category)
        : word.categories.includes(category) && !categories.includes(category));
      return { ...word, categories: next };
    }),
  };
}

export function addWords(study: VocabularyStudy, fields: VocabularyFields[], categories: Library[], merge: boolean) {
  const vocabulary = [...study.vocabulary];
  const indexes = new Map(vocabulary.map((word, index) => [wordKey(word.word), index]));
  let added = 0;
  let duplicates = 0;
  for (const fieldsItem of fields) {
    const key = wordKey(fieldsItem.word);
    if (!key) continue;
    const index = indexes.get(key);
    if (index !== undefined) {
      duplicates += 1;
      if (merge) {
        const word = vocabulary[index];
        vocabulary[index] = { ...word, categories: [...new Set([...word.categories, ...categories])] };
      }
      continue;
    }
    indexes.set(key, vocabulary.length);
    vocabulary.push({ ...fieldsItem, word: fieldsItem.word.trim(), categories: [...categories], id: crypto.randomUUID(), createdAt: Date.now() });
    added += 1;
  }
  return { study: { ...study, vocabulary }, added, duplicates };
}

function pack(card: Card): StoredCard {
  return { ...card, due: card.due.getTime(), last_review: card.last_review?.getTime() };
}

export function scheduler(settings: StudySettings) {
  return fsrs({
    request_retention: settings.retention,
    learning_steps: ['1m', '10m'],
    relearning_steps: ['10m'],
  });
}

export function recall(schedulerInstance: ReturnType<typeof fsrs>, card: MemoryCard, now: number) {
  if (card.fsrs.state === State.New || card.fsrs.last_review === undefined) return undefined;
  return schedulerInstance.forgetting_curve(Math.max(0, (now - card.fsrs.last_review) / 86_400_000), card.fsrs.stability);
}

export const isStable = (card: StoredCard) => card.state === State.Review && card.stability >= STABLE_DAYS;
export const isLearning = (card: StoredCard) => card.state === State.Learning || card.state === State.Relearning;
export const isDue = (card: StoredCard, now: number) => card.state !== State.New && card.due <= now;

export function wordStatuses(card: MemoryCard | undefined, now: number): Set<WordStatus> {
  if (!card || card.fsrs.state === State.New) return new Set(['new']);
  const statuses = new Set<WordStatus>();
  if (isLearning(card.fsrs)) statuses.add('learning');
  if (isDue(card.fsrs, now)) statuses.add('due');
  if (isStable(card.fsrs)) statuses.add('stable');
  return statuses;
}

export function dueCards(study: VocabularyStudy, scope: Scope, now: number) {
  const words = new Set(study.vocabulary.filter(word => inScope(word, scope)).map(word => word.id));
  return Object.entries(study.cards)
    .filter(([, card]) => words.has(card.wordId) && isDue(card.fsrs, now))
    .sort(([, a], [, b]) => Number(isLearning(b.fsrs)) - Number(isLearning(a.fsrs)) || a.fsrs.due - b.fsrs.due)
    .map(([id]) => id);
}

export function newCandidates(study: VocabularyStudy, scope: Scope) {
  return study.vocabulary.filter(word => inScope(word, scope) &&
    (study.cards[cardKey(word.id)]?.fsrs.state ?? State.New) === State.New);
}

export function startTask(study: VocabularyStudy, scope: Scope, mode: StudyMode, now: number) {
  const key = taskKey(scope, mode);
  const previous = study.tasks[key];
  let cards = study.cards;
  let queue: string[];
  if (mode === 'new') {
    if (previous && nextCard(study, previous, now)) return study;
    cards = { ...cards };
    queue = newCandidates(study, scope).map(word => {
      const id = cardKey(word.id);
      cards[id] ??= { wordId: word.id, fsrs: pack(createEmptyCard(now)) };
      return id;
    });
  } else {
    queue = dueCards(study, scope, now);
    if (previous) {
      const rated = new Set(taskLogs(study, previous).map(log => log.cardId));
      const due = new Set(queue);
      // A later FSRS interval starts fresh when the previous batch was completed.
      if (previous.queue.some(id => due.has(id) && !rated.has(id))) {
        const queued = new Set(previous.queue);
        const newlyDue = queue.filter(id => !queued.has(id));
        if (!newlyDue.length) return study;
        const resumed = { ...previous, queue: [...previous.queue, ...newlyDue], revision: previous.revision + 1 };
        return { ...study, tasks: { ...study.tasks, [key]: resumed } };
      }
    }
  }
  if (!queue.length) return study;
  const task = { id: crypto.randomUUID(), mode, scope, queue, revision: 0 };
  return { ...study, cards, tasks: { ...study.tasks, [key]: task } };
}

export const taskLogs = (study: VocabularyStudy, task: StudyTask) =>
  study.logs.filter(log => !log.archived && log.sessionId === task.id);

export function nextCard(study: VocabularyStudy, task: StudyTask, now: number, prefer?: string) {
  const available = task.queue.filter(id => {
    const card = study.cards[id]?.fsrs;
    return card && (task.mode === 'new' ? card.state === State.New : isDue(card, now));
  });
  if (prefer && available.includes(prefer)) return prefer;
  if (task.mode === 'review') available.sort((a, b) => {
    const first = study.cards[a].fsrs;
    const second = study.cards[b].fsrs;
    return Number(isLearning(second)) - Number(isLearning(first)) || first.due - second.due;
  });
  return available[0];
}

export function saveRating(
  study: VocabularyStudy, task: StudyTask, id: string, expected: MemoryCard['fsrs'],
  result: RecordLogItem, ratedAt: number, durationMs: number,
): VocabularyStudy {
  const key = taskKey(task.scope, task.mode);
  const current = study.tasks[key];
  if (current?.id !== task.id || current.revision !== task.revision || nextCard(study, current, result.log.review.getTime(), id) !== id) {
    throw new Error('这张卡片的状态已变化，请重新查看答案。');
  }
  const memory = study.cards[id];
  if (memory.fsrs.reps !== expected.reps || memory.fsrs.last_review !== expected.last_review || memory.fsrs.due !== expected.due) {
    throw new Error('这张卡片已在其他任务中评分，请重新查看答案。');
  }
  const after = pack(result.card);
  const log: ReviewLog = {
    id: crypto.randomUUID(), sessionId: task.id, cardId: id, ratedAt, durationMs,
    before: memory.fsrs, after,
    fsrs: { ...result.log, review: result.log.review.getTime(), due: result.log.due.getTime() },
  };
  return {
    ...study,
    cards: { ...study.cards, [id]: { ...memory, fsrs: after } },
    logs: [...study.logs, log],
    tasks: { ...study.tasks, [key]: { ...current, revision: current.revision + 1 } },
  };
}

export function undoRating(study: VocabularyStudy, task: StudyTask) {
  const key = taskKey(task.scope, task.mode);
  const current = study.tasks[key];
  const log = study.logs[study.logs.length - 1];
  if (!log || !canUndoRating(study, task) || current?.id !== task.id || current.revision !== task.revision) {
    throw new Error('只能撤销最近一次评分。');
  }
  const memory = study.cards[log.cardId];
  return {
    ...study,
    cards: { ...study.cards, [log.cardId]: { ...memory, fsrs: log.before } },
    logs: study.logs.slice(0, -1),
    tasks: { ...study.tasks, [key]: { ...current, revision: current.revision + 1 } },
  };
}

export function canUndoRating(study: VocabularyStudy, task: StudyTask) {
  const log = study.logs[study.logs.length - 1];
  if (!log || log.archived || log.sessionId !== task.id) return false;
  const card = study.cards[log.cardId]?.fsrs;
  return card?.reps === log.after.reps && card.due === log.after.due && card.last_review === log.after.last_review;
}

export function dayStart(now: number, offset = 0) {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() + offset);
  return date.getTime();
}

export function windowDays(now: number, first: number, length: number) {
  return Array.from({ length }, (_, index) => dayStart(now, first + index));
}

export function pendingStep(study: VocabularyStudy, scope: Scope, now: number) {
  const group = new Set(study.vocabulary.filter(word => inScope(word, scope)).map(word => word.id));
  const next = Object.values(study.cards)
    .filter(card => group.has(card.wordId) && isLearning(card.fsrs) && card.fsrs.due > now)
    .reduce((at, card) => Math.min(at, card.fsrs.due), Infinity);
  return Number.isFinite(next) ? next : undefined;
}

export function studyStats(study: VocabularyStudy, now: number, scope: Scope = 'all') {
  const today = dayStart(now);
  const tomorrow = dayStart(now, 1);
  const words = new Set(study.vocabulary.filter(word => inScope(word, scope)).map(word => word.id));
  const cards = Object.entries(study.cards).filter(([, card]) => words.has(card.wordId));
  const activity = new Map<number, { newWords: number; reviews: number }>();
  const studiedWords = new Set<string>();
  const finished = new Set<string>();
  const carry = new Set<string>();
  const growth = new Map<number, number>();
  const stableCards = new Set<string>();
  const logOrder = [...study.logs].sort((a, b) => a.ratedAt - b.ratedAt);
  for (const log of logOrder) {
    const day = dayStart(log.ratedAt);
    const counts = activity.get(day) ?? { newWords: 0, reviews: 0 };
    if (log.before.state === State.New && !studiedWords.has(log.cardId)) counts.newWords += 1;
    else counts.reviews += 1;
    studiedWords.add(log.cardId);
    activity.set(day, counts);
    if (log.archived) continue;
    const card = study.cards[log.cardId];
    if (!card || !words.has(card.wordId)) continue;
    if (log.ratedAt >= today && log.ratedAt < tomorrow && log.before.state !== State.New) {
      finished.add(log.cardId);
      if (log.after.due <= now) carry.add(log.cardId);
      else carry.delete(log.cardId);
    }
    if (isStable(log.after)) stableCards.add(log.cardId);
    else stableCards.delete(log.cardId);
    growth.set(day, stableCards.size);
  }
  let streak = 0;
  const first = activity.has(today) ? 0 : -1;
  while (activity.has(dayStart(now, first - streak))) streak += 1;
  const forecast = new Map<number, number>();
  const due = new Set<string>();
  for (const [id, card] of cards) {
    if (card.fsrs.state === State.New) continue;
    if (card.fsrs.due <= now) due.add(id);
    const day = dayStart(card.fsrs.due);
    if (day >= tomorrow) forecast.set(day, (forecast.get(day) ?? 0) + 1);
  }
  return {
    activity, growth, forecast, streak,
    stable: new Set(cards.filter(([, card]) => isStable(card.fsrs)).map(([, card]) => card.wordId)).size,
    finished: finished.size,
    due: due.size,
    dailyTotal: new Set([...due, ...finished]).size,
    repeatedDue: [...carry].filter(id => due.has(id)).length,
  };
}

export function summarize(logs: ReviewLog[]) {
  const first = new Map<string, ReviewLog>();
  for (const log of logs) if (!first.has(log.cardId)) first.set(log.cardId, log);
  const newCount = [...first.values()].filter(log => log.before.state === State.New).length;
  const successes = (items: ReviewLog[]) => items.filter(log => log.fsrs.rating !== Rating.Again).length;
  return {
    completed: first.size, newCount, reviews: first.size - newCount, ratings: logs.length,
    durationMs: logs.reduce((total, log) => total + log.durationMs, 0),
    firstSuccess: successes([...first.values()]), success: successes(logs),
  };
}

export function intervalLabel(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 1) return '即将到期';
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes < 1440) return `${Math.round(minutes / 60)} 小时`;
  return `${Math.round(minutes / 1440)} 天`;
}

function stringField(value: unknown) {
  return typeof value === 'string' ? value : Array.isArray(value) ? value.filter(item => typeof item === 'string').join('\n') : '';
}

export function fieldsFromLegacy(raw: Record<string, unknown>): VocabularyFields {
  return {
    word: stringField(raw.word), chineseMeaning: stringField(raw.chineseMeaning) || stringField(raw.meaning),
    phonetic: stringField(raw.phonetic), partOfSpeech: stringField(raw.partOfSpeech),
    fullMeaning: stringField(raw.fullMeaning), englishDefinition: stringField(raw.englishDefinition),
    synonyms: [...new Set([stringField(raw.synonyms), stringField(raw.paraphrasing)].flatMap(value => value.split('\n')).filter(Boolean))].join('\n'),
    collocations: stringField(raw.collocations), exampleSentence: stringField(raw.exampleSentence),
    exampleTranslation: stringField(raw.exampleTranslation), notes: stringField(raw.notes) || stringField(raw.note),
  };
}

export function legacyProjection(word: Vocabulary): VocabularyCard {
  const original = word.legacy?.[0];
  const oldStatus = original?.status;
  const status = oldStatus === 'learning' || oldStatus === 'vague' || oldStatus === 'mastered' ? oldStatus : 'unlearned';
  const oldCategory = original?.vocabCategory;
  let vocabCategory: VocabularyCard['vocabCategory'];
  if (word.categories.includes('task2')) vocabCategory = 'task2';
  else if (word.categories.some(category => category === 'charts' || category === 'map' || category === 'process')) vocabCategory = 'task1';
  else if (oldCategory === 'writing' || oldCategory === 'task1' || oldCategory === 'task2') vocabCategory = oldCategory;
  return {
    id: word.id, word: word.word, phonetic: word.phonetic, partOfSpeech: word.partOfSpeech,
    chineseMeaning: word.chineseMeaning, meaning: word.chineseMeaning, fullMeaning: word.fullMeaning,
    englishDefinition: word.englishDefinition, paraphrasing: word.synonyms.split('\n').filter(Boolean),
    exampleSentence: word.exampleSentence, exampleTranslation: word.exampleTranslation,
    topicTag: stringField(original?.topicTag), status, vocabCategory,
    reviewCount: typeof original?.reviewCount === 'number' ? original.reviewCount : 0,
    fromWriting: original?.fromWriting === true, isCustom: !original || original?.isCustom === true,
  };
}
