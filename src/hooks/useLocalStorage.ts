import { useState, useEffect, useCallback, useRef } from 'react';

export type LocalStorageWriteResult =
  | { ok: true }
  | { ok: false; reason: 'quota' | 'unavailable' };

type StorageUpdate<T> = T | ((previous: T) => T);

export function useLocalStorage<T>(
  key: string,
  initialValue: T
): [T, (value: StorageUpdate<T>) => LocalStorageWriteResult] {
  const [storedValue, setStoredValue] = useState<T>(() => {
    try {
      const item = window.localStorage.getItem(key);
      return item ? (JSON.parse(item) as T) : initialValue;
    } catch (error) {
      console.error(`Error reading localStorage key "${key}":`, error);
      return initialValue;
    }
  });
  const currentValue = useRef(storedValue);

  const setValue = useCallback(
    (value: StorageUpdate<T>): LocalStorageWriteResult => {
      try {
        const nextValue = value instanceof Function ? value(currentValue.current) : value;
        // Persist before scheduling a render so callers can handle a failed write.
        window.localStorage.setItem(key, JSON.stringify(nextValue));
        currentValue.current = nextValue;
        setStoredValue(() => nextValue);
        return { ok: true };
      } catch (error) {
        const reason =
          error instanceof DOMException && error.name === 'QuotaExceededError'
            ? 'quota'
            : 'unavailable';
        return { ok: false, reason };
      }
    },
    [key]
  );

  useEffect(() => {
    try {
      if (window.localStorage.getItem(key) === null) {
        window.localStorage.setItem(key, JSON.stringify(storedValue));
      }
    } catch {
      // A missing default can remain in memory when storage is unavailable.
    }
  }, [key, storedValue]);

  return [storedValue, setValue];
}
