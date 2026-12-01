import { DEFAULT_DEEPSEEK_ENDPOINT, extractAndParseJson } from './geminiEvaluator';
import { EMPTY_FIELDS, wordKey } from './vocabularyStudy';
import type { VocabularyFields } from './vocabularyStudy';
import type { DeepSeekConfig } from '../types/ielts';

export const VOCABULARY_BATCH_SIZE = 8;
export type EntryInput = Pick<VocabularyFields, 'word' | 'chineseMeaning'>;

export function parseEntryInput(input: string, bulk: boolean) {
  const entries = new Map<string, EntryInput>();
  let count = 0;
  for (const line of bulk ? input.split(/\r?\n/) : [input]) {
    const [word, ...meaning] = bulk ? line.split('\t') : [line];
    const key = wordKey(word);
    if (!key) continue;
    count += 1;
    const chineseMeaning = meaning.join(' ').trim();
    const previous = entries.get(key);
    if (!previous) entries.set(key, { word: word.trim(), chineseMeaning });
    else if (!previous.chineseMeaning && chineseMeaning) entries.set(key, { ...previous, chineseMeaning });
  }
  return { entries: [...entries.values()], count };
}

const systemPrompt = `你是英语词汇编辑。为用户给定的每个英文词或短语补充词汇详情。只处理给定条目。
保留每条的整数 id 和英文 word 原文。把所有结果放入同一个 JSON 对象的 items 数组。无法辨认的输入可省略。
每个结果都要有简洁中文释义 meaning、英式 IPA phonetic（短语也给出）、词性 pos、常见英文搭配 collocations、同义表达 synonyms、英文例句 exampleSentence 和中文译文 exampleTranslation。
collocations 和 synonyms 各给最多 3 个贴合词义的表达，没有合适表达时填 []。不输出分类。
只返回形如 {"items":[{"id":0,"word":"retain","meaning":"保留；保持","phonetic":"/rɪˈteɪn/","pos":"v.","collocations":["retain information"],"synonyms":["keep"],"exampleSentence":"People retain information through practice.","exampleTranslation":"人们通过练习记住信息。"}]} 的 JSON。`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

function lines(values: unknown[]) {
  return [...new Set(values.map(text).filter(Boolean))].join('\n');
}

function readDetails(payload: unknown, words: string[]) {
  if (!isRecord(payload) || !Array.isArray(payload.items)) throw new Error('AI 返回的词汇格式有误。');
  const details = new Map<string, VocabularyFields>();
  for (const item of payload.items) {
    if (!isRecord(item) || typeof item.id !== 'number' || !Number.isInteger(item.id)) continue;
    const word = words[item.id];
    if (word === undefined || wordKey(text(item.word)) !== wordKey(word)) continue;
    const chineseMeaning = text(item.meaning);
    const phonetic = text(item.phonetic);
    const partOfSpeech = text(item.pos);
    const exampleSentence = text(item.exampleSentence);
    const exampleTranslation = text(item.exampleTranslation);
    if (!chineseMeaning || !phonetic || !partOfSpeech || !exampleSentence || !exampleTranslation ||
        !Array.isArray(item.collocations) || !Array.isArray(item.synonyms)) continue;
    details.set(wordKey(word), {
      ...EMPTY_FIELDS, word, chineseMeaning, phonetic, partOfSpeech, exampleSentence, exampleTranslation,
      collocations: lines(item.collocations), synonyms: lines(item.synonyms),
    });
  }
  return details;
}

export async function completeVocabularyBatch(words: string[], config: DeepSeekConfig, signal: AbortSignal) {
  const request = new AbortController();
  const cancel = () => request.abort();
  if (signal.aborted) cancel();
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 45_000);
  try {
    const response = await fetch(config.endpoint.trim() || DEFAULT_DEEPSEEK_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.apiKey.trim() },
      signal: request.signal,
      body: JSON.stringify({
        model: 'deepseek-v4-flash',
        temperature: 0.3,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: JSON.stringify(words.map((word, id) => ({ id, word }))) },
        ],
      }),
    });
    if (!response.ok) throw new Error('AI 入库请求失败。');
    const payload: unknown = await response.json();
    const choices = isRecord(payload) && Array.isArray(payload.choices) ? payload.choices : [];
    const choice: unknown = choices[0];
    const content = isRecord(choice) && isRecord(choice.message) ? text(choice.message.content) : '';
    if (!content) throw new Error('AI 没有返回词汇。');
    return readDetails(extractAndParseJson(content), words);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}
