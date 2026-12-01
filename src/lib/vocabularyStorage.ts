import { Rating, State } from 'ts-fsrs';
import {
  EMPTY_FIELDS, LIBRARIES, cardKey, emptyStudy, fieldsFromLegacy, wordKey,
} from './vocabularyStudy';
import type { MemoryCard, Vocabulary, VocabularyFields, VocabularyStudy } from './vocabularyStudy';

export const LEGACY_VOCABULARY_KEY = 'ielts_studio_vocab_deck_v1';
export const VOCABULARY_BACKUP_KEY = 'ielts_studio_vocab_deck_v1_fsrs_backup';
export const MULTI_CARD_BACKUP_KEY = 'ielts_studio_vocab_study_v2';
export const VOCABULARY_STUDY_KEY = 'ielts_studio_vocab_study_v3';

const categoryIds = new Set<string>(LIBRARIES.map(item => item.id));
const oldTrainings = ['recognition', 'spelling', 'dictation', 'expression'] as const;
type OldTraining = typeof oldTrainings[number];
type MultiCardStudy = Omit<VocabularyStudy, 'version' | 'cards'> & {
  version: 2;
  cards: Record<string, MemoryCard & { training: OldTraining }>;
};
const fieldNames = Object.keys(EMPTY_FIELDS) as (keyof VocabularyFields)[];

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function number(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function timestamp(value: unknown): value is number {
  return number(value) && value <= 8.64e15;
}

function state(value: unknown) {
  return value === State.New || value === State.Learning || value === State.Review || value === State.Relearning;
}

function own(object: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function validCard(value: unknown) {
  return record(value) && state(value.state) && timestamp(value.due) &&
    (value.state === State.New ? value.last_review === undefined : timestamp(value.last_review)) &&
    ['stability', 'difficulty', 'elapsed_days', 'scheduled_days', 'learning_steps', 'reps', 'lapses'].every(key => number(value[key]));
}

function validate(value: unknown): value is VocabularyStudy | MultiCardStudy {
  if (!record(value) || (value.version !== 2 && value.version !== 3) || !Array.isArray(value.vocabulary) || !record(value.cards) ||
    !Array.isArray(value.logs) || !record(value.settings) || !record(value.tasks)) return false;
  const { vocabulary, cards, logs, settings, tasks } = value;
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const word of vocabulary) {
    if (!record(word) || typeof word.id !== 'string' || !word.id || ids.has(word.id) ||
      typeof word.word !== 'string' || !wordKey(word.word) || keys.has(wordKey(word.word)) ||
      !fieldNames.every(field => typeof word[field] === 'string') || !timestamp(word.createdAt) ||
      !Array.isArray(word.categories) || !word.categories.every(id => typeof id === 'string' && categoryIds.has(id)) ||
      (word.legacy !== undefined && (!Array.isArray(word.legacy) || !word.legacy.every(record)))) return false;
    ids.add(word.id);
    keys.add(wordKey(word.word));
  }
  if (!Object.entries(cards).every(([key, card]) => record(card) && typeof card.wordId === 'string' && ids.has(card.wordId) &&
    (value.version === 3
      ? key === cardKey(card.wordId)
      : oldTrainings.some(training => training === card.training && key === `${card.wordId}|${training}`)) &&
    validCard(card.fsrs))) return false;
  if (!logs.every(log => record(log) && typeof log.id === 'string' && typeof log.sessionId === 'string' &&
    typeof log.cardId === 'string' && own(cards, log.cardId) && timestamp(log.ratedAt) &&
    number(log.durationMs) && validCard(log.before) && validCard(log.after) && record(log.fsrs) &&
    [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy].some(rating => rating === (log.fsrs as Record<string, unknown>).rating) &&
    state(log.fsrs.state) && timestamp(log.fsrs.review) && timestamp(log.fsrs.due) &&
    (log.sourceCardId === undefined || typeof log.sourceCardId === 'string') &&
    (log.archived === undefined || typeof log.archived === 'boolean'))) return false;
  if (!Object.entries(tasks).every(([key, task]) => record(task) && typeof task.id === 'string' &&
    typeof task.scope === 'string' && (task.scope === 'all' || task.scope === 'uncategorized' || categoryIds.has(task.scope)) &&
    (task.mode === 'new' || task.mode === 'review') && key === `${task.scope}|${task.mode}` && number(task.revision) &&
    Array.isArray(task.queue) && task.queue.every(id => typeof id === 'string' && own(cards, id)))) return false;
  return number(settings.retention) && settings.retention >= 0.7 && settings.retention <= 0.99 &&
    typeof settings.autoplay === 'boolean' && typeof settings.sound === 'boolean' && typeof settings.shortcuts === 'boolean';
}

function migrateMultiCard(old: MultiCardStudy): VocabularyStudy {
  const selected = new Map<string, string>();
  const cards: VocabularyStudy['cards'] = {};
  const byWord = new Map<string, [string, MultiCardStudy['cards'][string]][]>();
  for (const entry of Object.entries(old.cards)) {
    const group = byWord.get(entry[1].wordId) ?? [];
    group.push(entry);
    byWord.set(entry[1].wordId, group);
  }
  for (const [wordId, group] of byWord) {
    // The existing recognition schedule is for the same English-to-meaning recall.
    // If it was never rated, continue the most recently rated schedule for this word.
    const recognition = group.find(([, card]) => card.training === 'recognition' && card.fsrs.state !== State.New);
    const [id, card] = recognition ?? group.reduce((best, item) =>
      (item[1].fsrs.last_review ?? -1) > (best[1].fsrs.last_review ?? -1) ? item : best);
    selected.set(wordId, id);
    cards[cardKey(wordId)] = { wordId, fsrs: card.fsrs };
  }
  const logs = old.logs.map(log => {
    const { wordId } = old.cards[log.cardId];
    return { ...log, cardId: cardKey(wordId), sourceCardId: log.cardId, archived: selected.get(wordId) !== log.cardId };
  });
  const tasks: VocabularyStudy['tasks'] = {};
  for (const [key, task] of Object.entries(old.tasks)) {
    const queue = task.queue.flatMap(id => {
      const { wordId } = old.cards[id];
      return selected.get(wordId) === id ? [cardKey(wordId)] : [];
    });
    if (queue.length) tasks[key] = { ...task, queue: [...new Set(queue)] };
  }
  const { retention, autoplay, shortcuts, sound } = old.settings;
  return { version: 3, vocabulary: old.vocabulary, cards, logs, tasks, settings: { retention, autoplay, shortcuts, sound } };
}

export function migrateLegacy(input: unknown): VocabularyStudy {
  if (!Array.isArray(input)) throw new Error('旧词库格式无法读取，原始数据仍可从备份恢复。');
  const study = emptyStudy();
  const byWord = new Map<string, Vocabulary>();
  const ids = new Set<string>();
  input.forEach((raw, index) => {
    if (!record(raw) || typeof raw.word !== 'string' || !wordKey(raw.word)) return;
    const key = wordKey(raw.word);
    const fields = fieldsFromLegacy(raw);
    const categories = LIBRARIES.map(item => item.id).filter(id =>
      (Array.isArray(raw.categories) && raw.categories.includes(id)) || (id === 'task2' && raw.vocabCategory === 'task2'));
    const existing = byWord.get(key);
    if (existing) {
      for (const field of fieldNames) {
        if (field !== 'word' && fields[field] && existing[field] !== fields[field]) {
          existing[field] = [...new Set([existing[field], fields[field]].filter(Boolean))].join('\n');
        }
      }
      existing.categories = [...new Set([...existing.categories, ...categories])];
      existing.legacy?.push(raw);
      return;
    }
    let id = typeof raw.id === 'string' && raw.id ? raw.id : `legacy-${index}`;
    while (ids.has(id)) id += '-copy';
    ids.add(id);
    byWord.set(key, { ...fields, id, createdAt: 0, categories, legacy: [raw] });
  });
  study.vocabulary = [...byWord.values()];
  return study;
}

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;

export function readStudy(storage: StorageAccess): VocabularyStudy {
  const saved = storage.getItem(VOCABULARY_STUDY_KEY);
  if (saved !== null) {
    let parsed: unknown;
    try { parsed = JSON.parse(saved); } catch { /* Keep the original snapshot for recovery. */ }
    if (!validate(parsed) || parsed.version !== 3) throw new Error('当前词库数据无法读取，已停止写入以保留原始记录。');
    return parsed;
  }
  const multiCard = storage.getItem(MULTI_CARD_BACKUP_KEY);
  if (multiCard !== null) {
    let parsed: unknown;
    try { parsed = JSON.parse(multiCard); } catch { /* Keep the original snapshot for recovery. */ }
    if (!validate(parsed) || parsed.version !== 2) throw new Error('上一版词库数据无法读取，原有备份已保留。');
    const study = migrateMultiCard(parsed);
    storage.setItem(VOCABULARY_STUDY_KEY, JSON.stringify(study));
    return study;
  }
  const old = storage.getItem(LEGACY_VOCABULARY_KEY);
  let study = emptyStudy();
  if (old !== null) {
    if (storage.getItem(VOCABULARY_BACKUP_KEY) !== old) storage.setItem(VOCABULARY_BACKUP_KEY, old);
    let parsed: unknown;
    try { parsed = JSON.parse(old); } catch { /* migrateLegacy reports the unreadable format. */ }
    study = migrateLegacy(parsed);
  }
  storage.setItem(VOCABULARY_STUDY_KEY, JSON.stringify(study));
  return study;
}

export function withVocabularyLock<T>(work: () => T): Promise<T> {
  return typeof navigator.locks?.request === 'function'
    ? navigator.locks.request(VOCABULARY_STUDY_KEY, work)
    : Promise.resolve().then(work);
}

export function writeStudy(storage: StorageAccess, update: (study: VocabularyStudy) => VocabularyStudy) {
  const current = readStudy(storage);
  const next = update(current);
  if (next !== current) storage.setItem(VOCABULARY_STUDY_KEY, JSON.stringify(next));
  return next;
}
