const { test } = require('node:test');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const { fsrs, State, Rating } = require('ts-fsrs');

function load(path, fetch = globalThis.fetch) {
  const result = esbuild.buildSync({
    entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['ts-fsrs'],
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', 'fetch', result.outputFiles[0].text)(module, module.exports, require, fetch);
  return module.exports;
}

const core = load('src/lib/vocabularyStudy.ts');
const {
  LEGACY_VOCABULARY_KEY, MULTI_CARD_BACKUP_KEY, VOCABULARY_BACKUP_KEY, VOCABULARY_STUDY_KEY, readStudy, writeStudy,
} = load('src/lib/vocabularyStorage.ts');
const {
  DEFAULT_SETTINGS, EMPTY_FIELDS, addWords, canUndoRating, cardKey, changeCategories, dayStart, dueCards, emptyStudy,
  newCandidates, nextCard, pendingStep, saveRating, scheduler, startTask, studyStats, summarize, taskKey, taskLogs, undoRating,
} = core;

const now = new Date(2026, 11, 1, 10).getTime();
const word = (word, chineseMeaning = '测试释义') => ({ ...EMPTY_FIELDS, word, chineseMeaning });

test('bulk vocabulary entry trims lines, identifies repeats and preserves a supplied meaning', () => {
  const { parseEntryInput } = load('src/lib/vocabularyImport.ts');
  assert.deepEqual(parseEntryInput('   retain\r\n\r\nＲＥＴＡＩＮ\t保留\n  carry out  \n', true), {
    entries: [{ word: 'retain', chineseMeaning: '保留' }, { word: 'carry out', chineseMeaning: '' }],
    count: 3,
  });
  assert.deepEqual(parseEntryInput('  carry out  ', false), {
    entries: [{ word: 'carry out', chineseMeaning: '' }], count: 1,
  });
});

test('AI vocabulary results are matched to the requested word and retain all dictionary fields', async () => {
  const fixture = {
    word: 'carry out', meaning: '实施', phonetic: '/ˈkæri aʊt/', pos: '短语动词',
    collocations: ['carry out research'], synonyms: ['conduct'],
    exampleSentence: 'They carry out research.', exampleTranslation: '他们开展研究。',
    categories: ['listening'],
  };
  const config = { endpoint: 'https://example.invalid/vocab', apiKey: 'test-token', model: 'deepseek-v4-pro' };
  const { completeVocabularyBatch } = load('src/lib/vocabularyImport.ts', async (url, options) => {
    assert.equal(url, config.endpoint);
    const payload = JSON.parse(options.body);
    assert.deepEqual(JSON.parse(payload.messages[1].content), [
      { id: 0, word: 'carry out' }, { id: 1, word: 'coordinate' },
    ]);
    return { ok: true, json: async () => ({
      choices: [{ message: { content: JSON.stringify({ items: [
        { id: 1, ...fixture },
        { id: 0, ...fixture },
        { id: 1, word: 'coordinate', meaning: '协调' },
      ] }) } }],
    }) };
  });
  const result = await completeVocabularyBatch(['carry out', 'coordinate'], config, new AbortController().signal);
  assert.equal(result.size, 1);
  assert.deepEqual(result.get('carry out'), {
    ...EMPTY_FIELDS, word: 'carry out', chineseMeaning: '实施', phonetic: '/ˈkæri aʊt/', partOfSpeech: '短语动词',
    collocations: 'carry out research', synonyms: 'conduct',
    exampleSentence: 'They carry out research.', exampleTranslation: '他们开展研究。',
  });
});

function storage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

function learn(study, mode, scope, time, rating) {
  const task = study.tasks[taskKey(scope, mode)];
  const id = nextCard(study, task, time);
  const before = study.cards[id].fsrs;
  const result = scheduler(study.settings).repeat(before, time)[rating];
  return saveRating(study, task, id, before, result, time, 1234);
}

test('a fresh profile starts empty and one click creates one card per eligible word in scope', () => {
  const sp = storage();
  let study = readStudy(sp);
  assert.equal(study.vocabulary.length, 0);
  study = addWords(study, [word('allocate')], ['listening'], false).study;
  study = addWords(study, [word('estimate')], ['reading'], false).study;
  const [a] = study.vocabulary;
  assert.equal(Object.keys(study.cards).length, 0);
  study = startTask(study, 'listening', 'new', now);
  assert.deepEqual(Object.keys(study.cards), [cardKey(a.id)]);
  assert.equal(study.cards[cardKey(a.id)].fsrs.state, State.New);
  assert.equal(study.logs.length, 0);
  assert.deepEqual(dueCards(study, 'all', now + 500 * 86400000), []);
});

test('migration backs up original data, merges identical words and preserves legacy marks without scheduling', () => {
  const original = JSON.stringify([
    { id: 'old', word: 'Estimate', chineseMeaning: '估算', fullMeaning: '原有释义', phonetic: '/test/', exampleSentence: 'An estimate.', notes: '用户笔记', status: 'mastered', reviewCount: 83, lastReviewedAt: '2026-11-01' },
    { id: 'copy', word: ' estimate ', chineseMeaning: '判断', exampleTranslation: '旧例句译文', paraphrasing: ['forecast'], vocabCategory: 'task2' },
    { id: 'legacy-task1', word: 'trajectory', vocabCategory: 'task1' },
  ]);
  const sp = storage({ [LEGACY_VOCABULARY_KEY]: original });
  const migrated = readStudy(sp);
  assert.equal(sp.getItem(VOCABULARY_BACKUP_KEY), original);
  assert.equal(sp.getItem(LEGACY_VOCABULARY_KEY), original);
  assert.deepEqual(readStudy(sp), migrated);
  const [first, second] = migrated.vocabulary;
  assert.equal(first.id, 'old');
  assert.equal(first.chineseMeaning, '估算\n判断');
  assert.equal(first.fullMeaning, '原有释义');
  assert.equal(first.exampleSentence, 'An estimate.');
  assert.equal(first.exampleTranslation, '旧例句译文');
  assert.equal(first.notes, '用户笔记');
  assert.equal(first.legacy[0].status, 'mastered');
  assert.equal(first.legacy[0].reviewCount, 83);
  assert.deepEqual(first.categories, ['task2']);
  assert.deepEqual(second.categories, []);
  assert.deepEqual(migrated.cards, {});
  assert.deepEqual(migrated.logs, []);
});

test('a failed write leaves the backup and original untouched, and a retry completes migration once', () => {
  const original = JSON.stringify([{ id: 'old', word: 'estimate' }]);
  const sp = storage({ [LEGACY_VOCABULARY_KEY]: original });
  const blocked = { ...sp, setItem(key, value) {
    if (key === VOCABULARY_STUDY_KEY) throw new DOMException('Storage full', 'QuotaExceededError');
    sp.setItem(key, value);
  } };
  assert.throws(() => readStudy(blocked), { name: 'QuotaExceededError' });
  assert.equal(sp.getItem(VOCABULARY_BACKUP_KEY), original);
  assert.equal(readStudy(sp).vocabulary.length, 1);
  const saved = sp.getItem(VOCABULARY_STUDY_KEY);
  assert.throws(() => writeStudy(blocked, current => addWords(current, [word('process')], [], false).study));
  assert.equal(sp.getItem(VOCABULARY_STUDY_KEY), saved);
  sp.setItem(VOCABULARY_STUDY_KEY, '{invalidJSON');
  assert.throws(() => readStudy(sp), /停止写入/);
  assert.equal(sp.getItem(VOCABULARY_STUDY_KEY), '{invalidJSON');
});

test('each preview uses the official FSRS output and grading is atomic and idempotent per attempt', () => {
  const seeded = addWords(emptyStudy(), [word('allocate')], ['reading'], false).study;
  const [item] = seeded.vocabulary;
  const study = startTask(seeded, 'reading', 'new', now);
  const task = study.tasks['reading|new'];
  const id = task.queue[0];
  const before = study.cards[id].fsrs;
  const actual = scheduler(DEFAULT_SETTINGS).repeat(before, now);
  const official = fsrs({ request_retention: 0.9, learning_steps: ['1m', '10m'], relearning_steps: ['10m'] });
  for (const rating of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) {
    const result = saveRating(study, task, id, before, actual[rating], now + 2000, 2000);
    assert.deepEqual(actual[rating], official.next(before, now, rating));
    assert.equal(result.cards[id].fsrs.due, actual[rating].card.due.getTime());
    assert.equal(result.logs[0].fsrs.review, now);
    assert.equal(result.logs[0].ratedAt, now + 2000);
    assert.equal(result.logs[0].fsrs.rating, rating);
    assert.throws(() => saveRating(result, task, id, before, actual[rating], now + 3000, 3000), /状态已变化/);
    assert.deepEqual(undoRating(result, result.tasks['reading|new']).cards[id].fsrs, before);
    assert.deepEqual(undoRating(result, result.tasks['reading|new']).logs, []);
  }
});

test('classification and duplicate entry operations share cards and preserve learning state and logs', () => {
  let study = addWords(emptyStudy(), [word('Allocate')], ['reading'], false).study;
  const [item] = study.vocabulary;
  const ids = new Set([item.id]);
  study = startTask(study, 'reading', 'new', now);
  study = learn(study, 'new', 'reading', now, Rating.Again);
  const cards = study.cards;
  const logs = study.logs;
  const duplicate = addWords(study, [word('  ALLOCATE ')], ['listening'], true);
  assert.equal(duplicate.added, 0);
  assert.equal(duplicate.duplicates, 1);
  study = changeCategories(duplicate.study, ids, ['speaking'], 'add');
  study = changeCategories(study, ids, ['speaking'], 'remove');
  const due = cards[cardKey(item.id)].fsrs.due;
  assert.equal(dueCards(study, 'all', due).length, 1);
  assert.deepEqual(dueCards(study, 'reading', due), dueCards(study, 'listening', due));
  study = changeCategories(study, ids, [], 'replace');
  assert.equal(study.vocabulary.length, 1);
  assert.deepEqual(study.vocabulary[0].categories, []);
  assert.equal(study.cards, cards);
  assert.equal(study.logs, logs);
  assert.equal(dueCards(study, 'reading', due).length, 0);
  assert.equal(dueCards(study, 'uncategorized', due).length, 1);
});

test('short steps wait until due, persist across reload, and do not inflate progress or first-recall success', () => {
  const sp = storage();
  let study = writeStudy(sp, current => addWords(current, [word('trend')], [], false).study);
  const [item] = study.vocabulary;
  study = writeStudy(sp, current => startTask(current, 'all', 'new', now));
  assert.ok(nextCard(readStudy(sp), study.tasks['all|new'], now));
  study = writeStudy(sp, current => learn(current, 'new', 'all', now, Rating.Again));
  const id = cardKey(item.id);
  const firstDue = study.cards[id].fsrs.due;
  assert.equal(pendingStep(study, 'all', firstDue - 1), firstDue);
  assert.deepEqual(dueCards(study, 'all', firstDue - 1), []);
  study = writeStudy(sp, current => startTask(current, 'all', 'review', firstDue));
  assert.equal(nextCard(readStudy(sp), study.tasks['all|review'], firstDue), id);
  study = writeStudy(sp, current => learn(current, 'review', 'all', firstDue, Rating.Again));
  const secondDue = study.cards[id].fsrs.due;
  assert.equal(nextCard(study, study.tasks['all|review'], secondDue - 1), undefined);
  assert.equal(nextCard(study, study.tasks['all|review'], secondDue), id);
  study = writeStudy(sp, current => learn(current, 'review', 'all', secondDue, Rating.Good));
  const report = summarize(study.logs.slice(1));
  assert.equal(report.completed, 1);
  assert.equal(report.ratings, 2);
  assert.equal(report.firstSuccess, 0);
  assert.equal(report.success, 1);
  assert.equal(studyStats(readStudy(sp), secondDue).finished, 1);
  study = writeStudy(sp, current => undoRating(current, current.tasks['all|review']));
  assert.equal(study.logs.length, 2);
  assert.equal(study.cards[id].fsrs.due, secondDue);
  assert.deepEqual(studyStats(study, secondDue).activity.get(dayStart(secondDue)), { newWords: 1, reviews: 1 });
});

test('choosing new words on another shelf honors the mode and shares the same FSRS schedule', () => {
  let study = addWords(emptyStudy(), [word('allocate'), word('estimate')], ['reading', 'listening'], false).study;
  const [first, second] = study.vocabulary;
  study = startTask(study, 'reading', 'new', now);
  study = learn(study, 'new', 'reading', now, Rating.Again);
  const due = study.cards[cardKey(first.id)].fsrs.due;
  assert.deepEqual(newCandidates(study, 'listening').map(item => item.id), [second.id]);
  study = startTask(study, 'listening', 'new', due);
  assert.deepEqual(study.tasks['listening|new'].queue, [cardKey(second.id)]);
  assert.equal(study.tasks['listening|review'], undefined);
  study = startTask(study, 'listening', 'review', due);
  assert.deepEqual(study.tasks['listening|review'].queue, [cardKey(first.id)]);
  assert.deepEqual(dueCards(study, 'all', due), [cardKey(first.id)]);
  study = learn(study, 'review', 'listening', due, Rating.Easy);
  assert.equal(nextCard(study, study.tasks['reading|new'], due), cardKey(second.id));
  assert.equal(Object.keys(study.cards).length, 2);
});

test('new and review tasks resume independently after reload and only review cards at their FSRS due time', () => {
  const sp = storage();
  const write = update => writeStudy(sp, update);
  const open = (mode, time) => write(current => startTask(current, 'all', mode, time));
  const rate = (mode, time, grade) => write(current => learn(current, mode, 'all', time, grade));
  const words = ['allocate', 'estimate', 'retain', 'indicate', 'sustain'].map(name => word(name));
  write(current => addWords(current, words, [], false).study);
  const initial = open('new', now);
  const newTask = initial.tasks['all|new'];
  const [first, second, later, fourth, fifth] = newTask.queue;
  rate('new', now, Rating.Again);
  rate('new', now, Rating.Again);
  const learned = rate('new', now, Rating.Easy);
  const due = learned.cards[first].fsrs.due;
  assert.ok(learned.cards[later].fsrs.due > due);
  assert.deepEqual(dueCards(readStudy(sp), 'all', due - 1), []);
  assert.equal(open('review', due - 1).tasks['all|review'], undefined);
  assert.deepEqual(open('new', due).cards, learned.cards);
  const reviewing = open('review', due);
  const reviewTask = reviewing.tasks['all|review'];
  assert.deepEqual(reviewTask.queue, [first, second]);
  rate('review', due, Rating.Easy);

  const resumed = open('new', due);
  assert.equal(resumed.tasks['all|new'].id, newTask.id);
  assert.equal(nextCard(resumed, resumed.tasks['all|new'], due), fourth);
  assert.equal(taskLogs(resumed, newTask).length, 3);
  const afterNew = rate('new', due, Rating.Good);
  assert.deepEqual(afterNew.tasks['all|review'], resumed.tasks['all|review']);

  const backToReview = open('review', due);
  assert.equal(backToReview.tasks['all|review'].id, reviewTask.id);
  assert.equal(nextCard(backToReview, reviewTask, due), second);
  assert.equal(taskLogs(backToReview, reviewTask).length, 1);
  rate('review', due, Rating.Easy);
  const final = readStudy(sp);
  assert.equal(nextCard(final, final.tasks['all|new'], due), fifth);
  assert.equal(taskLogs(final, newTask).length, 4);
  assert.deepEqual(dueCards(final, 'all', due), []);
  assert.deepEqual(final.cards[later], learned.cards[later]);
  assert.equal(final.cards[first].fsrs.reps, 2);
  assert.equal(final.vocabulary.length, words.length);
  assert.equal(Object.keys(final.cards).length, words.length);

  const nextInterval = final.cards[first].fsrs.due;
  const nextReview = open('review', nextInterval);
  assert.notEqual(nextReview.tasks['all|review'].id, reviewTask.id);
  assert.equal(taskLogs(nextReview, nextReview.tasks['all|review']).length, 0);
  assert.deepEqual(nextReview.tasks['all|review'].queue, dueCards(final, 'all', nextInterval));
});

test('resuming a partial review includes newly due words once and retains its progress', () => {
  let study = addWords(emptyStudy(), ['earlier', 'pending', 'later'].map(name => word(name)), [], false).study;
  study = startTask(study, 'all', 'new', now);
  const newTask = study.tasks['all|new'];
  const [first, second, third] = newTask.queue;
  for (const grade of [Rating.Again, Rating.Again, Rating.Good]) study = learn(study, 'new', 'all', now, grade);
  const later = study.cards[third].fsrs.due;
  const firstDue = study.cards[first].fsrs.due;
  assert.ok(later > firstDue);
  study = startTask(study, 'all', 'review', firstDue);
  const review = study.tasks['all|review'];
  assert.deepEqual(review.queue, [first, second]);
  study = learn(study, 'review', 'all', firstDue, Rating.Easy);
  const cards = study.cards;
  study = startTask(study, 'all', 'review', later);
  assert.equal(study.tasks['all|review'].id, review.id);
  assert.deepEqual(study.tasks['all|review'].queue, [first, second, third]);
  assert.equal(taskLogs(study, review).length, 1);
  assert.equal(study.cards, cards);
  assert.equal(startTask(study, 'all', 'review', later), study);
});

test('multi-card migration preserves the recognition schedule, fallback schedule, all reviews and original data', () => {
  const seeded = addWords(emptyStudy(), [word('allocate'), word('estimate')], ['reading'], false).study;
  const [first, second] = seeded.vocabulary;
  const old = { ...seeded, version: 2, cards: {}, logs: [], settings: { ...DEFAULT_SETTINGS, defaultTraining: 'expression' } };
  function oldAttempt(item, training, time, rating) {
    let attempt = startTask({ ...emptyStudy(), vocabulary: [item] }, 'all', 'new', time);
    attempt = learn(attempt, 'new', 'all', time, rating);
    const card = attempt.cards[cardKey(item.id)];
    const id = item.id + '|' + training;
    old.cards[id] = { ...card, training };
    old.logs.push({ ...attempt.logs[0], cardId: id });
    return card.fsrs;
  }
  oldAttempt(first, 'dictation', now - 1000, Rating.Good);
  const preferred = oldAttempt(first, 'recognition', now, Rating.Easy);
  oldAttempt(first, 'spelling', now + 1000, Rating.Again);
  oldAttempt(second, 'expression', now, Rating.Easy);
  const fallback = oldAttempt(second, 'spelling', now + 1000, Rating.Good);
  old.tasks['all|new'] = { id: old.logs[4].sessionId, scope: 'all', mode: 'new', revision: 1, queue: Object.keys(old.cards) };
  const original = JSON.stringify(old);
  const sp = storage({ [MULTI_CARD_BACKUP_KEY]: original });
  const result = readStudy(sp);

  assert.equal(sp.getItem(MULTI_CARD_BACKUP_KEY), original);
  assert.deepEqual(readStudy(sp), result);
  assert.equal(Object.keys(result.cards).length, 2);
  assert.deepEqual(result.cards[cardKey(first.id)].fsrs, preferred);
  assert.deepEqual(result.cards[cardKey(second.id)].fsrs, fallback);
  assert.deepEqual(result.tasks['all|new'].queue, [cardKey(first.id), cardKey(second.id)]);
  assert.equal(result.logs.length, 5);
  assert.deepEqual(result.logs.map(log => log.sourceCardId), old.logs.map(log => log.cardId));
  assert.deepEqual(result.logs.map(log => log.archived), [true, false, true, true, false]);
  assert.deepEqual(studyStats(result, now + 1000).activity.get(dayStart(now)), { newWords: 2, reviews: 3 });
  assert.equal(canUndoRating(result, result.tasks['all|new']), true);
  assert.equal(result.settings.defaultTraining, undefined);
});

test('daily counts roll at local midnight and overdue tasks carry over', () => {
  const beforeMidnight = dayStart(now, 1) - 30_000;
  let study = addWords(emptyStudy(), [word('estimate')], [], false).study;
  const [item] = study.vocabulary;
  study = startTask(study, 'all', 'new', beforeMidnight);
  study = learn(study, 'new', 'all', beforeMidnight, Rating.Again);
  const card = study.cards[cardKey(item.id)].fsrs;
  assert.equal(studyStats(study, beforeMidnight).forecast.get(dayStart(now, 1)), 1);
  assert.equal(studyStats(study, beforeMidnight).due, 0);
  const late = dayStart(now, 2) + 1000;
  assert.equal(studyStats(study, late).finished, 0);
  assert.equal(studyStats(study, late).due, 1);
  study = startTask(study, 'all', 'review', late);
  study = learn(study, 'review', 'all', late, Rating.Hard);
  assert.equal(studyStats(study, late).finished, 1);
  assert.deepEqual(studyStats(study, late).activity.get(dayStart(card.last_review)), { newWords: 1, reviews: 0 });
  assert.deepEqual(studyStats(study, late).activity.get(dayStart(late)), { newWords: 0, reviews: 1 });
  assert.equal(studyStats(study, late).dailyTotal, 1);
  assert.equal(studyStats(study, late).streak, 1);
});

test('forgetting a long-term card enters relearning and restores stable counts on undo', () => {
  let study = addWords(emptyStudy(), [word('allocate')], [], false).study;
  const [item] = study.vocabulary;
  const id = cardKey(item.id);
  study = startTask(study, 'all', 'new', now);
  study = learn(study, 'new', 'all', now, Rating.Easy);
  let due = study.cards[id].fsrs.due;
  study = startTask(study, 'all', 'review', due);
  study = learn(study, 'review', 'all', due, Rating.Easy);
  assert.equal(studyStats(study, due).stable, 1);
  due = study.cards[id].fsrs.due;
  study = startTask(study, 'all', 'review', due);
  study = learn(study, 'review', 'all', due, Rating.Again);
  const card = study.cards[id].fsrs;
  assert.equal(card.state, State.Relearning);
  assert.equal(card.lapses, 1);
  assert.equal(card.due - due, 600_000);
  assert.equal(studyStats(study, due).stable, 0);
  assert.deepEqual(dueCards(study, 'all', card.due), [id]);
  const undone = undoRating(study, study.tasks['all|review']);
  assert.equal(undone.cards[id].fsrs.state, State.Review);
  assert.equal(studyStats(undone, due).stable, 1);
});
