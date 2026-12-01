import { useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Download } from 'lucide-react';
import type { UpdateStudy } from '../../hooks/useVocabularyStudy';
import { STABLE_DAYS, wordKey } from '../../lib/vocabularyStudy';
import type { StudySettings, Vocabulary, VocabularyFields, VocabularyStudy } from '../../lib/vocabularyStudy';
import { LEGACY_VOCABULARY_KEY, MULTI_CARD_BACKUP_KEY, VOCABULARY_BACKUP_KEY } from '../../lib/vocabularyStorage';
import { CategoryButtons, StudyDialog } from './VocabularyUI';

const fields: { key: keyof VocabularyFields; label: string; multiline?: boolean }[] = [
  { key: 'word', label: '单词或短语' },
  { key: 'chineseMeaning', label: '中文释义' },
  { key: 'phonetic', label: '音标' },
  { key: 'partOfSpeech', label: '词性' },
  { key: 'collocations', label: '常见搭配', multiline: true },
  { key: 'synonyms', label: '同义表达', multiline: true },
  { key: 'exampleSentence', label: '例句', multiline: true },
  { key: 'exampleTranslation', label: '例句译文', multiline: true },
  { key: 'fullMeaning', label: '完整释义', multiline: true },
  { key: 'englishDefinition', label: '英文释义 / 语境提示', multiline: true },
  { key: 'notes', label: '笔记', multiline: true },
];

export function VocabularyWordEditor({ word, update, close }: {
  word: Vocabulary; update: UpdateStudy; close: () => void;
}) {
  const original = useRef(word).current;
  const [values, setValues] = useState<VocabularyFields>(word);
  const [categories, setCategories] = useState(word.categories);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!wordKey(values.word) || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    const edits: Partial<VocabularyFields> = {};
    for (const { key } of fields) {
      if (values[key] !== original[key]) edits[key] = values[key].trim();
    }
    try {
      await update(current => {
        const nextKey = wordKey(edits.word ?? '');
        if (nextKey && current.vocabulary.some(item => item.id !== word.id && wordKey(item.word) === nextKey)) {
          throw new Error('这条词汇已存在。');
        }
        return { ...current, vocabulary: current.vocabulary.map(item => item.id === word.id
          ? { ...item, ...edits, categories: categories === original.categories ? item.categories : categories }
          : item) };
      });
      close();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '无法保存词汇。');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return <form onSubmit={save} className="vs-form vs-inline-editor" aria-label="编辑词汇">
    <div className="vs-fields">
      {fields.map(({ key, label, multiline }) => {
        const props = { value: values[key], readOnly: saving, onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
          setValues(current => ({ ...current, [key]: event.target.value }));
        } };
        return <label key={key}>{label}{multiline ? <textarea {...props} rows={2} /> : <input {...props} autoFocus={key === 'word'} required={key === 'word'} />}</label>;
      })}
    </div>
    <fieldset disabled={saving}><legend>分类</legend><CategoryButtons value={categories} onChange={setCategories} /></fieldset>
    {word.legacy && <details className="vs-more"><summary>旧版学习标记</summary>
      <ul>{word.legacy.map((item, index) => <li key={index}>
        {({ unlearned: '未学习', learning: '学习中', vague: '模糊', mastered: '已掌握' } as Record<string, string>)[String(item.status)] ?? '无标记'}
        {typeof item.reviewCount === 'number' && (' · 旧版复习 ' + item.reviewCount + ' 次')}
      </li>)}</ul>
    </details>}
    {error && <p className="vs-message" role="alert">{error}</p>}
    <div className="vs-dialog-footer">
      <button className="vs-btn" type="button" disabled={saving} onClick={close}>取消</button>
      <button className="vs-btn vs-primary" disabled={saving || !wordKey(values.word)}>保存修改</button>
    </div>
  </form>;
}

export function VocabularySettings({ study, update, close }: { study: VocabularyStudy; update: UpdateStudy; close: () => void }) {
  const [values, setValues] = useState<StudySettings>(study.settings);
  const [retention, setRetention] = useState(String(Math.round(study.settings.retention * 100)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try { await update(current => ({ ...current, settings: { ...values, retention: Number(retention) / 100 } })); close(); }
    catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }

  function download() {
    try {
      const payload = {
        kind: 'ielts-vocabulary-study', exportedAt: new Date().toISOString(), study,
        previousStudyBackup: localStorage.getItem(MULTI_CARD_BACKUP_KEY),
        legacyBackup: localStorage.getItem(VOCABULARY_BACKUP_KEY) ?? localStorage.getItem(LEGACY_VOCABULARY_KEY),
      };
      const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `ielts-vocabulary-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError('词库导出失败，请检查浏览器的下载权限。'); }
  }

  return <StudyDialog title="学习设置" onClose={close}><form className="vs-form vs-settings" onSubmit={save}>
    <label className="vs-setting-row"><span>目标记忆保留率<small>用于之后的评分和调度</small></span>
      <span className="vs-retention"><input aria-label="目标记忆保留率" type="number" min={70} max={99} required value={retention}
        onChange={event => setRetention(event.target.value)} /> %</span></label>
    {([
      ['autoplay', '自动播放发音'], ['sound', '学习完成提示音'], ['shortcuts', '键盘快捷键'],
    ] as const).map(([key, title]) => <label className="vs-setting-row" key={key}>{title}<input type="checkbox" role="switch" checked={values[key]}
      onChange={event => setValues({ ...values, [key]: event.target.checked })} /></label>)}
    <details className="vs-more"><summary>算法高级参数</summary>
      <p>FSRS-6 默认权重 · 初始学习 1 分钟、10 分钟 · 重新学习 10 分钟</p>
      <p>稳定记忆按进入长期复习且稳定性达到 {STABLE_DAYS} 天统计。</p>
    </details>
    <div className="vs-setting-row"><span>学习数据<small>{study.vocabulary.length} 词 · {Object.keys(study.cards).length} 张卡片 · {study.logs.length} 条评分</small></span>
      <button className="vs-btn" type="button" onClick={download}><Download size={15} />导出 JSON</button>
    </div>
    {error && <p className="vs-message" role="alert">{error}</p>}
    <div className="vs-dialog-footer"><button type="button" className="vs-btn" onClick={close}>取消</button>
      <button className="vs-btn vs-primary" disabled={busy}>保存设置</button></div>
  </form></StudyDialog>;
}
