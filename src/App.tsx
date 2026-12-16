import React, { useState, useCallback, useEffect, useMemo } from 'react';
import {
  ActiveTab,
  DeepSeekConfig,
  NoteItem,
  VocabularyCard,
  WritingEvaluationReport,
  WritingTaskType,
} from './types/ielts';
import {
  isLegacyBuiltInNote,
  normalizeNoteCategory,
  normalizeNoteSubType,
  REVIEW_NOTEBOOK_ID,
  REVIEW_NOTEBOOK_TITLE,
} from './lib/defaultNotes';
import { DEFAULT_DEEPSEEK_ENDPOINT } from './lib/geminiEvaluator';
import { addWords, fieldsFromLegacy, legacyProjection } from './lib/vocabularyStudy';
import { useVocabularyStudy } from './hooks/useVocabularyStudy';
import { useLocalStorage } from './hooks/useLocalStorage';
import { Navbar } from './components/Navbar';
import { ApiKeyModal } from './components/ApiKeyModal';
import { VocabularyModule } from './components/VocabularyModule';
import { WritingModule } from './components/WritingModule';
import { NotesModule } from './components/NotesModule';

export function App() {
  const [activeTab, setActiveTab] = useLocalStorage<ActiveTab>(
    'ielts_studio_active_tab_v1',
    'vocabulary'
  );

  const vocabulary = useVocabularyStudy();
  const { update: updateVocabulary } = vocabulary;
  const vocabCards = useMemo(
    () => vocabulary.study?.vocabulary.map(legacyProjection) ?? [],
    [vocabulary.study?.vocabulary]
  );

  const [aiConfig, setAiConfig] = useLocalStorage<DeepSeekConfig>(
    'ielts_studio_deepseek_config_v1',
    {
      apiKey: '',
      endpoint: DEFAULT_DEEPSEEK_ENDPOINT,
      model: 'deepseek-v4-pro',
    }
  );

  // Automatic localStorage migration: upgrade legacy 'deepseek-chat' / 'deepseek-reasoner' aliases to 'deepseek-v4-pro'
  useEffect(() => {
    if (
      aiConfig.model !== 'deepseek-v4-flash' &&
      aiConfig.model !== 'deepseek-v4-pro'
    ) {
      setAiConfig((prev) => ({
        ...prev,
        model: 'deepseek-v4-pro',
      }));
    }
  }, [aiConfig.model, setAiConfig]);

  // Independent Task 1 & Task 2 History Archives ('ielts_history_task1' & 'ielts_history_task2')
  const [task1Reports, setTask1Reports] = useLocalStorage<
    WritingEvaluationReport[]
  >('ielts_history_task1', []);

  const [task2Reports, setTask2Reports] = useLocalStorage<
    WritingEvaluationReport[]
  >('ielts_history_task2', []);

  // Automatic compatibility migration from legacy shared history ('ielts_studio_writing_reports_v1')
  useEffect(() => {
    try {
      const legacyRaw = window.localStorage.getItem(
        'ielts_studio_writing_reports_v1'
      );
      if (!legacyRaw) return;
      const legacyList = JSON.parse(legacyRaw);
      if (Array.isArray(legacyList) && legacyList.length > 0) {
        const migratedTask1: WritingEvaluationReport[] = [];
        const migratedTask2: WritingEvaluationReport[] = [];

        for (const item of legacyList) {
          if (!item || typeof item !== 'object') continue;
          const hasImage = Boolean(item.chartImageDataUrl || item.image);
          const summaryStr = String(item?.trTa?.summary || '');
          const isT1 =
            item.taskType === 'task1' ||
            hasImage ||
            /\bTA\b|Task Achievement|图表/i.test(summaryStr);

          if (isT1) {
            migratedTask1.push({
              ...item,
              taskType: 'task1',
              firstCriterionLabel: 'TA',
              image: item.image || item.chartImageDataUrl || null,
              chartImageDataUrl: item.chartImageDataUrl || item.image || null,
            });
          } else {
            migratedTask2.push({
              ...item,
              taskType: 'task2',
              firstCriterionLabel: 'TR',
              topicId: item.topicId || 'custom',
            });
          }
        }

        const task1Saved =
          migratedTask1.length === 0 || setTask1Reports((prev) => {
            const existingIds = new Set(prev.map((r) => r.id));
            const uniqueNew = migratedTask1.filter((r) => !existingIds.has(r.id));
            return [...prev, ...uniqueNew];
          }).ok;
        const task2Saved =
          migratedTask2.length === 0 || setTask2Reports((prev) => {
            const existingIds = new Set(prev.map((r) => r.id));
            const uniqueNew = migratedTask2.filter((r) => !existingIds.has(r.id));
            return [...prev, ...uniqueNew];
          }).ok;

        const migratedEveryReport =
          migratedTask1.length + migratedTask2.length === legacyList.length;
        if (task1Saved && task2Saved && migratedEveryReport) {
          window.localStorage.removeItem('ielts_studio_writing_reports_v1');
        }
      }
    } catch {
      // ignore migration parse errors
    }
  }, [setTask1Reports, setTask2Reports]);

  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);

  const handleIngestVocabFromWriting = useCallback(
    (card: Omit<VocabularyCard, 'id' | 'reviewCount' | 'status'>) => {
      void updateVocabulary(current => addWords(current, [fieldsFromLegacy(card)], [], false).study)
        .catch(error => window.alert(error.message));
    },
    [updateVocabulary]
  );

  const handleSaveWritingReport = useCallback(
    (report: WritingEvaluationReport) => {
      if (report.taskType === 'task1') {
        const normalizedT1: WritingEvaluationReport = {
          ...report,
          firstCriterionLabel: 'TA',
          image: report.image || report.chartImageDataUrl || null,
        };
        return setTask1Reports((prev) =>
          [normalizedT1, ...prev.filter((item) => item.id !== report.id)].map((item) =>
            item.image && item.image === item.chartImageDataUrl
              ? { ...item, chartImageDataUrl: undefined }
              : item
          )
        );
      }

      const normalizedT2: WritingEvaluationReport = {
        ...report,
        firstCriterionLabel: 'TR',
        topicId: report.topicId || 'custom',
      };
      return setTask2Reports((prev) => [
        normalizedT2,
        ...prev.filter((item) => item.id !== report.id),
      ]);
    },
    [setTask1Reports, setTask2Reports]
  );

  const handleDeleteWritingReport = useCallback(
    (reportId: string, taskType: WritingTaskType) => {
      if (taskType === 'task1') {
        setTask1Reports((prev) => prev.filter((r) => r.id !== reportId));
      } else {
        setTask2Reports((prev) => prev.filter((r) => r.id !== reportId));
      }
    },
    [setTask1Reports, setTask2Reports]
  );

  const handleUpdateWritingReport = useCallback(
    (updatedReport: WritingEvaluationReport) => {
      if (updatedReport.taskType === 'task1') {
        setTask1Reports((prev) =>
          prev.map((r) => (r.id === updatedReport.id ? updatedReport : r))
        );
      } else {
        setTask2Reports((prev) =>
          prev.map((r) => (r.id === updatedReport.id ? updatedReport : r))
        );
      }
    },
    [setTask1Reports, setTask2Reports]
  );

  const currentTab: ActiveTab =
    activeTab === 'writing'
      ? 'writing'
      : activeTab === 'notes'
      ? 'notes'
      : 'vocabulary';

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentTab]);

  // Knowledge Studio / Notes ('ielts_studio_notes') — purely user-created or excerpted notes (empty array by default)
  const [notes, setNotes] = useLocalStorage<NoteItem[]>(
    'ielts_studio_notes',
    []
  );

  // Automatically purge any legacy built-in notes ('builtin-note-*' or old built-in titles) & normalize category + subType
  useEffect(() => {
    if (!Array.isArray(notes)) {
      setNotes([]);
      return;
    }
    const needsMigration = notes.some((n) => {
      if (isLegacyBuiltInNote(n)) return true;
      const normCat = normalizeNoteCategory(n.category);
      const normSub = normalizeNoteSubType(normCat, n.subType);
      return normCat !== n.category || normSub !== n.subType;
    });
    if (needsMigration) {
      setNotes((prev) =>
        (Array.isArray(prev) ? prev : [])
          .filter((n) => !isLegacyBuiltInNote(n))
          .map((n) => {
            const normCat = normalizeNoteCategory(n.category);
            return {
              ...n,
              category: normCat,
              subType: normalizeNoteSubType(normCat, n.subType),
            };
          })
      );
    }
  }, [notes, setNotes]);

  const excerptedNoteKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const note of notes) {
      if (Array.isArray(note.sourceKeys)) {
        for (const k of note.sourceKeys) {
          keys.add(k);
        }
      }
    }
    return keys;
  }, [notes]);

  const handleExcerptToNotes = useCallback(
    (payload: { sourceKey: string; markdownBlock: string }) => {
      const nowIso = new Date().toISOString();
      setNotes((prev) => {
        const list = Array.isArray(prev) ? [...prev] : [];
        const reviewIdx = list.findIndex(
          (n) =>
            n.id === REVIEW_NOTEBOOK_ID || n.title === REVIEW_NOTEBOOK_TITLE
        );

        if (reviewIdx !== -1) {
          const existing = list[reviewIdx];
          const existingKeys = Array.isArray(existing.sourceKeys)
            ? existing.sourceKeys
            : [];
          if (existingKeys.includes(payload.sourceKey)) {
            return list;
          }
          const nextContent = existing.content.trim()
            ? `${existing.content.trim()}\n\n---\n\n${payload.markdownBlock}`
            : payload.markdownBlock;
          list[reviewIdx] = {
            ...existing,
            category: '摘录复盘',
            subType: '摘录复盘',
            content: nextContent,
            updatedAt: nowIso,
            sourceKeys: [...existingKeys, payload.sourceKey],
          };
          return list;
        }

        const newReviewNote: NoteItem = {
          id: REVIEW_NOTEBOOK_ID,
          title: REVIEW_NOTEBOOK_TITLE,
          category: '摘录复盘',
          subType: '摘录复盘',
          content: payload.markdownBlock,
          isPinned: true,
          updatedAt: nowIso,
          sourceKeys: [payload.sourceKey],
        };
        return [newReviewNote, ...list];
      });
    },
    [setNotes]
  );

  return (
    <div className="app-shell">
      <Navbar
        activeTab={currentTab}
        onSelectTab={setActiveTab}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
        hasApiKey={Boolean(aiConfig.apiKey.trim())}
      />

      <main className="app-workspace">
        {currentTab === 'vocabulary' ? (
          <VocabularyModule {...vocabulary} aiConfig={aiConfig} />
        ) : currentTab === 'writing' ? (
          <WritingModule
            aiConfig={aiConfig}
            task1Reports={task1Reports}
            task2Reports={task2Reports}
            onSaveReport={handleSaveWritingReport}
            onUpdateReport={handleUpdateWritingReport}
            onDeleteReport={handleDeleteWritingReport}
            vocabCards={vocabCards}
            onIngestVocab={handleIngestVocabFromWriting}
            onExcerptToNotes={handleExcerptToNotes}
            excerptedKeys={excerptedNoteKeys}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
          />
        ) : (
          <NotesModule
            notes={notes}
            onUpdateNotes={setNotes}
            aiConfig={aiConfig}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
            onIngestVocab={handleIngestVocabFromWriting}
            onExcerptToNotes={handleExcerptToNotes}
          />
        )}
      </main>

      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
        config={aiConfig}
        onSaveConfig={setAiConfig}
      />
    </div>
  );
}

export default App;
