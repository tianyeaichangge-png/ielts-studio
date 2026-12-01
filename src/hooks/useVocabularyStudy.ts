import { useCallback, useEffect, useState } from 'react';
import type { VocabularyStudy } from '../lib/vocabularyStudy';
import { readStudy, VOCABULARY_STUDY_KEY, withVocabularyLock, writeStudy } from '../lib/vocabularyStorage';

export type UpdateStudy = (update: (study: VocabularyStudy) => VocabularyStudy) => Promise<VocabularyStudy>;

function storageMessage(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError') return '浏览器存储空间不足。本次修改未保存，可以先导出词库数据。';
  return error instanceof Error ? error.message : '词库暂时无法保存。';
}

export function useVocabularyStudy() {
  const [study, setStudy] = useState<VocabularyStudy>();
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    const sync = () => {
      void withVocabularyLock(() => readStudy(window.localStorage)).then(value => {
        if (mounted) { setStudy(value); setError(''); }
      }).catch(reason => {
        if (mounted) setError(storageMessage(reason));
      });
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === VOCABULARY_STUDY_KEY || event.key === null) sync();
    };
    sync();
    window.addEventListener('storage', onStorage);
    return () => { mounted = false; window.removeEventListener('storage', onStorage); };
  }, []);

  const update: UpdateStudy = useCallback(async mutate => {
    try {
      const next = await withVocabularyLock(() => writeStudy(window.localStorage, mutate));
      setStudy(next);
      setError('');
      return next;
    } catch (reason) {
      const message = storageMessage(reason);
      setError(message);
      throw new Error(message);
    }
  }, []);
  return { study, update, error };
}
