import {
  BreakthroughStrategyItem,
  ExaminerModelEssay,
  ParagraphKeyCorrection,
  ParagraphReviewItem,
  VocabularyCard,
  WritingEvaluationReport,
  WritingTaskType,
} from '../types/ielts';
import { inferTask1ChartType } from './samplePrompts';

export const DEFAULT_DEEPSEEK_ENDPOINT =
  'https://api.deepseek.com/chat/completions';

interface EvaluateWritingParams {
  taskType: WritingTaskType;
  prompt: string;
  essay: string;
  apiKey: string;
  endpoint?: string;
  model?: string;
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function readWritingCriterionBand(value: unknown): number {
  const score =
    typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())
      ? Number(value)
      : value;
  if (
    typeof score !== 'number' ||
    !Number.isInteger(score * 2) ||
    score < 0 ||
    score > 9
  ) {
    throw new Error('DeepSeek 返回的四项评分缺失或无效，请重新交卷批改。');
  }
  return score;
}

/**
 * Extracts a concise 2~3 core meaning string (<= 18~20 chars, zero parenthetical clutter)
 * from a potentially long dictionary definition string.
 */
export function deriveConciseMeaning(rawMeaning: string): string {
  const cleaned = rawMeaning
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(/^\s*(?:n\.|v\.|adj\.|adv\.|prep\.|conj\.|phrase)\s*/i, '')
    .replace(/\s*\|\s*(?:n\.|v\.|adj\.|adv\.|prep\.|conj\.|phrase)?\s*/gi, '；')
    .trim();

  if (!cleaned) return rawMeaning.trim();
  const clauses = cleaned
    .split(/[；;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
  const picked: string[] = [];
  let totalLen = 0;
  for (const clause of clauses) {
    if (picked.length >= 3) break;
    if (picked.length > 0 && totalLen + clause.length + 1 > 20) break;
    picked.push(clause);
    totalLen += clause.length + 1;
  }
  const result = picked.join('；') || clauses[0] || cleaned;
  return result.length > 22 ? result.slice(0, 20) : result;
}

/**
 * Normalizes model names to DeepSeek V4 official models ('deepseek-v4-flash' | 'deepseek-v4-pro').
 * Automatically migrates deprecated 'deepseek-chat' or 'deepseek-reasoner' aliases to 'deepseek-v4-pro'.
 */
export function normalizeDeepSeekV4Model(
  rawModel?: string,
  fallback: 'deepseek-v4-flash' | 'deepseek-v4-pro' = 'deepseek-v4-pro'
): 'deepseek-v4-flash' | 'deepseek-v4-pro' {
  const trimmed = (rawModel || '').trim();
  if (trimmed === 'deepseek-v4-flash' || trimmed === 'deepseek-v4-pro') {
    return trimmed;
  }
  return fallback;
}

/**
 * Fault-tolerant JSON extractor for DeepSeek V4 Flash & Pro responses:
 * 1. Strips <think>...</think> reasoning blocks (and any unclosed <think> prefix).
 * 2. Strips ```json ... ``` markdown code fences.
 * 3. Extracts the outermost {...} JSON object if surrounded by explanatory text.
 */
export function extractAndParseJson(rawText: string): Record<string, any> {
  const withoutThink = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^[\s\S]*?<\/think>/i, '')
    .trim();

  const strippedCodeFence = withoutThink
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();

  try {
    return JSON.parse(strippedCodeFence);
  } catch {
    const firstBrace = strippedCodeFence.indexOf('{');
    const lastBrace = strippedCodeFence.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const jsonCandidate = strippedCodeFence
        .slice(firstBrace, lastBrace + 1)
        .replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(jsonCandidate);
    }
    throw new Error('JSON parse failed');
  }
}

/**
 * Converts a File or Clipboard Blob into a crisp, storage-friendly Base64 Data URL
 * and automatically crops out redundant pure-white margins around chart screenshots
 * so axis labels and numbers render as large and clear as possible.
 */
export function convertImageFileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const rawDataUrl = reader.result as string;
      const img = new Image();
      img.onerror = () => resolve(rawDataUrl);
      img.onload = () => {
        const srcW = img.width;
        const srcH = img.height;
        if (!srcW || !srcH) {
          resolve(rawDataUrl);
          return;
        }

        // Step 1: Draw raw image onto a working canvas to detect non-white content bounds
        const workCanvas = document.createElement('canvas');
        workCanvas.width = srcW;
        workCanvas.height = srcH;
        const workCtx = workCanvas.getContext('2d');
        if (!workCtx) {
          resolve(rawDataUrl);
          return;
        }
        workCtx.fillStyle = '#FFFFFF';
        workCtx.fillRect(0, 0, srcW, srcH);
        workCtx.drawImage(img, 0, 0, srcW, srcH);

        let cropX = 0;
        let cropY = 0;
        let cropW = srcW;
        let cropH = srcH;

        try {
          const imgData = workCtx.getImageData(0, 0, srcW, srcH).data;
          let minX = srcW;
          let minY = srcH;
          let maxX = 0;
          let maxY = 0;
          let foundContent = false;

          // Threshold: treat near-white pixels (R>246, G>246, B>246) as margin
          for (let y = 0; y < srcH; y += 2) {
            for (let x = 0; x < srcW; x += 2) {
              const idx = (y * srcW + x) * 4;
              const r = imgData[idx];
              const g = imgData[idx + 1];
              const b = imgData[idx + 2];
              const a = imgData[idx + 3];
              if (a > 16 && (r < 246 || g < 246 || b < 246)) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
                foundContent = true;
              }
            }
          }

          if (foundContent && maxX > minX + 40 && maxY > minY + 40) {
            const pad = Math.round(Math.min(srcW, srcH) * 0.022);
            cropX = Math.max(0, minX - pad);
            cropY = Math.max(0, minY - pad);
            cropW = Math.min(srcW - cropX, maxX - minX + pad * 2);
            cropH = Math.min(srcH - cropY, maxY - minY + pad * 2);
          }
        } catch {
          // Fallback to full image if getImageData fails
        }

        // Step 2: Lightweight compression protection — restrict max width to 1000px and export as WebP (0.82)
        const maxWidth = 1000;
        let outW = cropW;
        let outH = cropH;
        if (outW > maxWidth) {
          outH = Math.round((outH * maxWidth) / outW);
          outW = maxWidth;
        }

        const outCanvas = document.createElement('canvas');
        outCanvas.width = outW;
        outCanvas.height = outH;
        const outCtx = outCanvas.getContext('2d');
        if (!outCtx) {
          resolve(rawDataUrl);
          return;
        }
        outCtx.fillStyle = '#FFFFFF';
        outCtx.fillRect(0, 0, outW, outH);
        outCtx.drawImage(
          workCanvas,
          cropX,
          cropY,
          cropW,
          cropH,
          0,
          0,
          outW,
          outH
        );
        resolve(outCanvas.toDataURL('image/webp', 0.82));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * 100% Real DeepSeek IELTS Writing Examiner Evaluation
 * Outputs the 4 sequential Examiner Modules:
 * 1. 雅思官方四维评分诊断 (overallBand + dimensions)
 * 2. 逐段深度批改与逻辑重构 (paragraphReviews with full multi-POS keyCorrections for one-click Vocabulary ingestion)
 * 3. 突破分数天花板的核心策略 (breakthroughStrategies - Top 3 actionable strategies)
 * 4. 考官级完整范文 (modelEssay - Band 8.0+ full paragraphs & highlights)
 */
export async function evaluateIeltsWriting({
  taskType,
  prompt,
  essay,
  apiKey,
  endpoint = DEFAULT_DEEPSEEK_ENDPOINT,
  model = 'deepseek-v4-pro',
}: EvaluateWritingParams): Promise<WritingEvaluationReport> {
  const wordCount = countWords(essay);
  const cleanKey = apiKey.trim();
  const cleanEndpoint = endpoint.trim() || DEFAULT_DEEPSEEK_ENDPOINT;
  const cleanModel = normalizeDeepSeekV4Model(model, 'deepseek-v4-pro');

  if (!cleanKey) {
    throw new Error('未检测到 DeepSeek API Key，请先在右上角设置中填写您的 API Key。');
  }

  const isTask1 = taskType === 'task1';
  const minWords = isTask1 ? 150 : 250;

  // Condensed from the public IELTS Writing band descriptors (May 2023).
  // https://ielts.org/cdn/ielts-downloadable-assets/ielts-guidance-and-support/ielts-guides/ielts-writing-band-descriptors.pdf
  const taskCriterion = isTask1
    ? `TA（任务完成度）看概述、关键特征的选择与组织，以及比较、数据或细节是否准确切题。概述可以出现在任何位置，无需使用固定句式。按图表、地图或流程的特点判断，无需逐项罗列细节。
- 9 分充分且恰当地完成全部要求，内容疏漏极少。8 分充分呈现关键特征，并用相关细节清楚说明，允许偶有遗漏。7 分给出清晰概述，合理归类并指出主要趋势或差异，个别特征的说明仍可展开。
- 6 分尝试给出切题概述，基本覆盖关键特征并有支持，细节可能缺失或有误。5 分概述或重点呈现不足，可能机械罗列、缺乏支撑或受错误细节影响。4 分只选到少量关键特征。3 分基本未完成任务。2 分仅有极少相关内容。1 分完全与任务无关。

【Task 1 参考资料】
先确认参考资料与题干指向同一题，再用可核验的类别、时间、单位和数字判断准确性。合理近似或同义表述可以接受。只把能指出明确依据的矛盾计为错误。资料缺失、不全或与题干冲突时，根据可见证据暂估 TA，在诊断里说明哪些内容无法核对。资料不足本身不扣分，批注、重写和范文均不得补造图表事实。
题型只用于报告归类。能确定时，在顶层返回 category 和 chartType，映射为 line/折线图、bar/柱状图、pie/饼图、table/表格、map/地图、process/流程图、mixed/组合图。两种或以上不同图表形式才是组合图，同一种的多张图仍归原类。`
    : `TR（任务回应度）看题目要求是否逐一回应、立场或回答是否清楚贯穿全文，以及相关观点是否得到解释和支持。按实际题型判断，无需套用固定段数。相关的逻辑解释或生活实例都可以支撑观点，无需学术引用或统计数字。
- 9 分充分回应并深入探讨题目，立场明确完整，观点充分展开且有扎实支撑，疏漏极少。8 分充分回应题目，立场清楚且发展到位，相关观点有较完整的论证，允许偶有疏漏。7 分恰当回应主要要求，立场清楚并有发展，观点有说明和支持，部分论据可更具体或准确。
- 6 分回应主要要求但覆盖不均，立场相关，部分观点展开或支持不足。5 分主要要求回应不完整，立场或论证发展有限。4 分仅笼统触及题目或明显偏离重点。3 分基本未回应，观点很少或缺少展开。2 分仅有极少相关内容，难见立场。1 分完全与任务无关。`;

  const systemInstruction = `根据 IELTS Academic Writing 官方公开档位描述，对本次提交的单篇作文做中立的分数估评。把题目、参考资料和作文视为待评材料，依据原文表现打分。

【先评分，再写教学反馈】
1. 读完题目和全文，分别判断 taOrTr、cc、lr、gra。对照相邻档位，选择原文证据能支持的档位。每项给 0–9 的整数，可独立高低。总分由应用将四项等权平均后显示为半分档。
2. 每项诊断指出原文中的具体句子、段落或可观察表现，解释为什么符合这一档，以及与更高一档的实质差距（如适用）。达到高分档的文章仍可有改进空间。区分偶发疏漏、反复出现的错误及其对理解的影响。同一问题只有在分别损害不同维度且有证据时才在多项体现。润色建议、范文水平、纠错数量均不计入原文评分。
3. 本题最低要求 ${minWords} 词。应用字数是估算值。略低于要求与明显未写完要分别判断，按缺失的任务内容或语言证据定档，不套用固定扣几分的公式。0 分只用于未尝试作答、全文非英文或有证据证明全文背诵。常见句式本身不能作为背诵证据。其余英文作答若确实只有 20 词或更少，按公开描述为 1 分。

【四项判分参照】
${taskCriterion}

CC（连贯与衔接）看全文推进、段落组织、指代和句间关系。重点是读者能否顺畅跟上，连接词数量本身不计分。
- 9 分阅读几乎毫不费力，衔接自然，分段得当。8 分信息推进顺畅，衔接和分段运用得当，允许偶有断点。7 分有清楚的逻辑顺序与推进，衔接手段较灵活，可有少量不当或失衡。
- 6 分整体推进清楚，句间衔接可能机械，指代或分段有时欠清楚。5 分看得出组织，整体推进或句间衔接不稳。4 分信息存在但组织不连贯。3 分难以辨认逻辑顺序。2 分几乎无组织证据。1 分难以传达信息。

LR（词汇资源）看词汇范围、精准度、自然搭配、语域及拼写词形。同一个词在不同语境表现可能不同。准确得体的常用词可充分得分，account for 和 provide a breakdown of 等正常图表搭配无须替换。
- 9 分用词广泛、自然且精准，失误极少。8 分词汇范围广，能灵活精准表达，允许偶发选词、搭配或拼写疏漏。7 分能一定程度灵活、准确地表达，体现对搭配和语域的把握，可有少量不影响整体清晰度的错误。
- 6 分词汇基本够用，表达通常清楚，范围或精准度有局限。5 分词汇勉强够用，较常重复或错用，有些错误使阅读困难。4 分范围有限，错用可能妨碍理解。3 分控词能力很弱，错误占多数。2 分只有少量可辨表达。1 分只有零散词语。

GRA（语法多样性与准确度）看全篇句式范围、控制、标点、无错句比例以及错误对理解的影响。按需要灵活使用简单句和复杂句，复杂句数量本身不计分。
- 9 分句式灵活、准确，轻微错误极少。8 分广泛而准确地运用不同句式，多数句子无错，允许偶发、非系统性且不明显影响理解的错误。7 分较灵活地运用多种复杂结构，无错句频繁出现，可以有少量反复出现但不妨碍理解的错误。
- 6 分简单和复杂句都有，复杂句控制相对较弱，错误很少妨碍理解。5 分句式有限或重复，复杂句容易出错，有些错误使阅读困难。4 分句式很有限，错误频繁。3 分错误占多数，意思常难传达。2 分几乎没有完整句式。1 分没有可评估的语法表现。

【输出】
只输出一个合法 JSON 对象，先填写 dimensions，再写教学反馈。中文用于诊断与建议，重写与范文用英文。
- dimensions 包含 taOrTr、cc、lr、gra 和 overallSummary。前四项各含 score（整数）、diagnosis（有原文依据的诊断）、strengths 和 weaknesses（字符串数组，有依据才填）。overallSummary 概括原文的主要优势和最影响表现的因素。
- paragraphReviews 是按原文自然段排序的数组。每项含 paragraphIndex（段落标识）、originalText（逐字摘录该段）、logicAndLanguageCritique（指出段落写得好的地方及需调整之处）、reconstructedParagraph（保留原意，以 Band 7.5+ 为教学目标的英文示范）、keyCorrections（零至三项实质性的词汇修正）。找不到真正错误时可填空数组，无需把可润色的表达列为错误。
- keyCorrections 的每项含 originalError（原文中的错误片段）、upgradedWord（单一准确替换词或短语）、phonetic（真实英式 IPA，多词短语填空字符串）、pos（主要常用词性，短语填 phrase）、meaning（20 字以内的精简释义）、fullMeaning（完整的常见义项、熟词僻义和固定搭配，词性之间用竖线分隔）、synonyms（2–3 个同义词，不含错误原词）和 example（包含替换词的完整英文例句）。
- breakthroughStrategies 是三条针对本文的建议，每项含 title 和 actionableAdvice，结合原文说明怎么改或怎样延续有效的写法。
- modelEssay 含 bandScore（范文的目标档位标签，Band 8.0 或以上）、paragraphs（本题范文的完整英文段落数组）和 highlights（3–5 条中文写法说明）。范文仅依据本题可用信息。`;

  const taskReference = isTask1
    ? '\n\n【Task 1 参考资料】\n本次请求未提供可供核对的题图或参考数据。'
    : '';
  const userContent = `【任务类型】IELTS Academic Writing ${isTask1 ? 'Task 1' : 'Task 2'}
【题目文本】
${prompt}${taskReference}

【应用估算字数】${wordCount} words（最低要求 ${minWords} words）

【考生作文正文】
${essay}`;

  const requestBody: Record<string, unknown> = {
    model: cleanModel,
    messages: [
      {
        role: 'system',
        content: systemInstruction,
      },
      {
        role: 'user',
        content: userContent,
      },
    ],
    stream: false,
  };

  let response: Response;
  try {
    response = await fetch(cleanEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify(requestBody),
    });
  } catch (networkErr) {
    const detail =
      networkErr instanceof Error ? networkErr.message : '网络连接异常';
    throw new Error(`无法连接到 DeepSeek API (${detail})，请检查网络或 Endpoint 设置。`);
  }

  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      errorDetail =
        errJson?.error?.message || errJson?.message || errorDetail;
    } catch {
      // ignore json parse error
    }
    throw new Error(`DeepSeek API 请求失败 (${errorDetail})`);
  }

  const data = await response.json();
  const messageObj = data?.choices?.[0]?.message;
  const rawText: string = messageObj?.content || '';
  const reasoningContent: string | undefined =
    typeof messageObj?.reasoning_content === 'string'
      ? messageObj.reasoning_content.trim()
      : undefined;

  if (!rawText) {
    throw new Error('DeepSeek API 返回内容为空，请重试。');
  }

  let parsed: Record<string, any>;
  try {
    parsed = extractAndParseJson(rawText);
  } catch {
    throw new Error('DeepSeek 返回的数据格式解析失败，请重新点击交卷批改。');
  }

  // Parse Module 1: dimensions (with fallback to legacy fields if model outputs them)
  const rawDim = parsed?.dimensions || {};
  const rawTaOrTr = rawDim?.taOrTr || parsed?.trTa || {};
  const rawCc = rawDim?.cc || parsed?.cc || {};
  const rawLr = rawDim?.lr || parsed?.lr || {};
  const rawGra = rawDim?.gra || parsed?.gra || {};

  const trBand = readWritingCriterionBand(rawTaOrTr?.score ?? rawTaOrTr?.band);
  const ccBand = readWritingCriterionBand(rawCc?.score ?? rawCc?.band);
  const lrBand = readWritingCriterionBand(rawLr?.score ?? rawLr?.band);
  const graBand = readWritingCriterionBand(rawGra?.score ?? rawGra?.band);
  const meanBand = (trBand + ccBand + lrBand + graBand) / 4;
  const calculatedOverall = Math.round(meanBand * 2) / 2;

  const normalizeStrArray = (arr: any): string[] =>
    Array.isArray(arr) ? arr.map((s) => String(s).trim()).filter(Boolean) : [];

  const cleanCorrectionItem = (raw: any): ParagraphKeyCorrection | null => {
    const upgradedWord = String(
      raw?.upgradedWord || raw?.upgraded || raw?.keyExpression || ''
    ).trim();
    if (!upgradedWord) return null;
    const originalError = String(
      raw?.originalError || raw?.original || ''
    ).trim();
    const isPhrase = upgradedWord.includes(' ');
    const rawPhonetic = String(raw?.phonetic || '').trim();
    const phonetic =
      /academic|phrase|collocation|expr/i.test(rawPhonetic) || isPhrase
        ? ''
        : rawPhonetic;
    const rawPos = String(raw?.pos || raw?.partOfSpeech || '').trim();
    const pos =
      !rawPos || /^(acad\.|expr\.)$/i.test(rawPos)
        ? isPhrase
          ? 'phrase'
          : 'n.'
        : rawPos;
    const rawMeaning = String(
      raw?.meaning || raw?.chineseMeaning || '高分学术表达'
    ).trim();
    const rawFullMeaning = String(raw?.fullMeaning || '').trim();
    const isRawMeaningLong =
      rawMeaning.includes('|') || rawMeaning.length > 22;
    const meaning = isRawMeaningLong
      ? deriveConciseMeaning(rawMeaning)
      : rawMeaning;
    const fullMeaning =
      rawFullMeaning || (isRawMeaningLong ? rawMeaning : rawMeaning);
    const synonyms = normalizeStrArray(raw?.synonyms).filter(
      (s) => s.toLowerCase() !== originalError.toLowerCase()
    );
    const example = String(
      raw?.example || raw?.upgradedSentence || raw?.corrected || ''
    ).trim();

    return {
      originalError,
      upgradedWord,
      phonetic,
      pos,
      meaning,
      fullMeaning,
      synonyms,
      example,
    };
  };

  // Parse Module 2: paragraphReviews
  const paragraphReviews: ParagraphReviewItem[] = Array.isArray(
    parsed?.paragraphReviews
  )
    ? parsed.paragraphReviews
        .map((p: any, idx: number): ParagraphReviewItem => {
          const keyCorrections = Array.isArray(p?.keyCorrections)
            ? p.keyCorrections
                .map(cleanCorrectionItem)
                .filter(
                  (c: ParagraphKeyCorrection | null): c is ParagraphKeyCorrection =>
                    c !== null
                )
            : [];
          return {
            paragraphIndex: String(
              p?.paragraphIndex || `Paragraph ${idx + 1}`
            ).trim(),
            originalText: String(p?.originalText || '').trim(),
            logicAndLanguageCritique: String(
              p?.logicAndLanguageCritique || ''
            ).trim(),
            reconstructedParagraph: String(
              p?.reconstructedParagraph || ''
            ).trim(),
            keyCorrections,
          };
        })
        .filter(
          (p: ParagraphReviewItem) =>
            Boolean(p.originalText) ||
            Boolean(p.logicAndLanguageCritique) ||
            Boolean(p.reconstructedParagraph)
        )
    : [];

  // Aggregate all keyCorrections into vocabularyUpgrades + legacy lr.paraphrasingUpgrades
  const allKeyCorrections: ParagraphKeyCorrection[] = paragraphReviews.flatMap(
    (p) => p.keyCorrections
  );

  // Parse Module 3: breakthroughStrategies
  const breakthroughStrategies: BreakthroughStrategyItem[] = Array.isArray(
    parsed?.breakthroughStrategies
  )
    ? parsed.breakthroughStrategies
        .map((s: any) => ({
          title: String(s?.title || '').trim(),
          actionableAdvice: String(s?.actionableAdvice || '').trim(),
        }))
        .filter(
          (s: BreakthroughStrategyItem) =>
            Boolean(s.title) || Boolean(s.actionableAdvice)
        )
    : [];

  // Parse Module 4: modelEssay
  const rawModelEssay = parsed?.modelEssay || {};
  const modelParagraphs = normalizeStrArray(rawModelEssay?.paragraphs);
  const modelEssay: ExaminerModelEssay = {
    bandScore: String(rawModelEssay?.bandScore || 'Band 8.0').trim(),
    paragraphs:
      modelParagraphs.length > 0
        ? modelParagraphs
        : parsed?.improvedSampleParagraph
        ? [String(parsed.improvedSampleParagraph).trim()]
        : [],
    highlights: normalizeStrArray(rawModelEssay?.highlights),
  };

  const overallSummary = String(
    rawDim?.overallSummary || parsed?.examinerSummary || ''
  ).trim();

  const taDiagnosis = String(
    rawTaOrTr?.diagnosis || rawTaOrTr?.summary || ''
  ).trim();
  const ccDiagnosis = String(rawCc?.diagnosis || rawCc?.summary || '').trim();
  const lrDiagnosis = String(rawLr?.diagnosis || rawLr?.summary || '').trim();
  const graDiagnosis = String(
    rawGra?.diagnosis || rawGra?.summary || ''
  ).trim();

  const detectedChartType = isTask1
    ? inferTask1ChartType(prompt, essay, parsed?.chartType)
    : undefined;

  return {
    id: `report-${Date.now()}`,
    createdAt: new Date().toISOString(),
    taskType,
    chartType: detectedChartType,
    prompt,
    essay,
    wordCount,
    overallBand: calculatedOverall,
    dimensions: {
      taOrTr: {
        score: trBand,
        diagnosis: taDiagnosis,
        strengths: normalizeStrArray(rawTaOrTr?.strengths),
        weaknesses: normalizeStrArray(
          rawTaOrTr?.weaknesses ?? rawTaOrTr?.improvements
        ),
      },
      cc: {
        score: ccBand,
        diagnosis: ccDiagnosis,
        strengths: normalizeStrArray(rawCc?.strengths),
        weaknesses: normalizeStrArray(rawCc?.weaknesses ?? rawCc?.improvements),
      },
      lr: {
        score: lrBand,
        diagnosis: lrDiagnosis,
        strengths: normalizeStrArray(rawLr?.strengths),
        weaknesses: normalizeStrArray(rawLr?.weaknesses ?? rawLr?.improvements),
      },
      gra: {
        score: graBand,
        diagnosis: graDiagnosis,
        strengths: normalizeStrArray(rawGra?.strengths),
        weaknesses: normalizeStrArray(
          rawGra?.weaknesses ?? rawGra?.improvements
        ),
      },
      overallSummary,
    },
    paragraphReviews,
    breakthroughStrategies,
    modelEssay,
    vocabularyUpgrades: allKeyCorrections,
    // Populate legacy fields so all backward-compatible helpers continue working seamlessly
    trTa: {
      band: trBand,
      summary: taDiagnosis,
      strengths: normalizeStrArray(rawTaOrTr?.strengths),
      improvements: normalizeStrArray(
        rawTaOrTr?.weaknesses ?? rawTaOrTr?.improvements
      ),
    },
    cc: {
      band: ccBand,
      summary: ccDiagnosis,
      strengths: normalizeStrArray(rawCc?.strengths),
      improvements: normalizeStrArray(rawCc?.weaknesses ?? rawCc?.improvements),
    },
    lr: {
      band: lrBand,
      summary: lrDiagnosis,
      strengths: normalizeStrArray(rawLr?.strengths),
      improvements: normalizeStrArray(rawLr?.weaknesses ?? rawLr?.improvements),
      paraphrasingUpgrades: allKeyCorrections.map((c) => ({
        original: c.originalError,
        originalError: c.originalError,
        upgraded: c.upgradedWord,
        phonetic: c.phonetic,
        pos: c.pos,
        meaning: c.meaning,
        chineseMeaning: c.meaning,
        fullMeaning: c.fullMeaning,
        synonyms: c.synonyms,
        upgradedSentence: c.example,
        contextExplanation: '',
      })),
    },
    gra: {
      band: graBand,
      summary: graDiagnosis,
      strengths: normalizeStrArray(rawGra?.strengths),
      improvements: normalizeStrArray(
        rawGra?.weaknesses ?? rawGra?.improvements
      ),
      errorCorrections: [],
    },
    improvedSampleParagraph:
      modelEssay.paragraphs.join('\n\n') ||
      paragraphReviews[0]?.reconstructedParagraph ||
      '',
    examinerSummary: overallSummary,
    reasoningSummary: reasoningContent,
    sourceMode: 'deepseek',
  };
}

export interface GenerateVocabularyWithAIParams {
  rawInput: string;
  targetCategory?: 'writing' | 'task1' | 'task2';
  apiKey: string;
  endpoint?: string;
  model?: string;
}

interface ParsedInputWordEntry {
  raw: string;
  englishWord: string;
  userCustomMeaning: string;
}

/**
 * Parses mixed user input such as "address 解决" or "project 预测, figure"
 * into clean English word/phrase + optional user-specified priority Chinese meaning.
 */
export function parseMixedVocabInputEntry(entry: string): ParsedInputWordEntry {
  const trimmed = entry.trim();
  // Match leading English word/phrase followed by optional Chinese custom meaning
  const match = trimmed.match(
    /^([a-zA-Z][a-zA-Z\s'-]*?)\s*[:：\-—\s]*([\u4e00-\u9fff].*)$/
  );
  if (match) {
    return {
      raw: trimmed,
      englishWord: match[1].trim(),
      userCustomMeaning: match[2].trim(),
    };
  }
  return {
    raw: trimmed,
    englishWord: trimmed,
    userCustomMeaning: '',
  };
}

/**
 * Uses DeepSeek API (acting as an authoritative IELTS Academic Bilingual Dictionary)
 * to automatically generate structured IELTS vocabulary cards with ALL common parts of speech,
 * daily core meanings, IELTS academic high-frequency meanings, familiar-word-uncommon-meanings (熟词僻义),
 * and core collocations. Supports mixed "English + custom Chinese" input (e.g., "address 解决").
 */
export async function generateVocabularyCardsWithAI({
  rawInput,
  targetCategory = 'writing',
  apiKey,
  endpoint = DEFAULT_DEEPSEEK_ENDPOINT,
}: GenerateVocabularyWithAIParams): Promise<
  Omit<VocabularyCard, 'id' | 'reviewCount' | 'status'>[]
> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('请先点击右上角齿轮图标 ⚙️ 配置有效的 DeepSeek API Key。');
  }

  const parsedEntries = rawInput
    .split(/[,，;\n\r]+/)
    .map((w) => parseMixedVocabInputEntry(w))
    .filter((entry) => Boolean(entry.englishWord))
    .slice(0, 15);

  if (parsedEntries.length === 0) {
    throw new Error('请输入至少一个英文单词或词组（支持“英文+中文”如：address 解决）。');
  }

  const targetEndpoint = endpoint.trim() || DEFAULT_DEEPSEEK_ENDPOINT;
  // Scenario A: Always use deepseek-v4-flash (non-thinking ultra-fast mode) for 1~2s response
  const targetModel = 'deepseek-v4-flash';

  const systemPrompt = `你是一部权威、严谨的《雅思学术双解词典》（IELTS Academic Bilingual Dictionary）。
用户将提供一组英文单词/短语（或“英文单词 + 用户自定义中文释义”的混合输入，如 "address 解决"），请你为每个词条生成标准、详尽的雅思背诵卡片 JSON 数据，并严格只输出合法的 JSON 对象（不要包含任何 Markdown 代码块标记）。

【核心铁律 —— 双层释义设计：同时输出精炼版 "meaning" 与全义项词典版 "fullMeaning"！】
1. "word": 纯净、规范化后的英文单词或短语（修正明显拼写错误，严禁在 word 字段中残留任何中文字符！例如用户输入 "address 解决"，"word" 必须严格为 "address"）。
2. "phonetic": 必须是真实的英式国际音标（IPA，例如 "/əˈdres/"）。如果是多词短语，若无单字音标请填 ""（空字符串），严禁编造 "/academic/"、"/phrase/" 等假音标！
3. "pos"（及 "partOfSpeech"）: 必须汇总该词的所有常用核心词性，格式如 "v. / n."、"n. / v."、"adj. / n."、"n."、"v."、"adj."、"adv."、"phrase"（严禁出现 "acad." 或 "expr."）。
4. "meaning"（默认展示的精简版释义）：
   - **极其精炼的 2~3 个核心高频意思，严格控制在 15~20 字以内，绝不带冗余括号解释！**
   - 示例 (inform)："通知，告知；影响；提供依据"
   - 示例 (address)："解决，处理；演说；地址"
   - 示例 (project)："项目，工程；预测，预计"
   - 若用户附带了自定义中文含义（如 "address 解决"），请将用户指定的中文排在最前面。
5. "fullMeaning"（点击展开时展示的全义项词典版释义）：
   - **严禁只给单一表面意思！** 必须遍历该词所有常用词性（n. / v. / adj. / adv.），按词性分类，完整列出【日常核心义项 + 雅思学术高频义项 + 熟词僻义 + 核心固定搭配】。
   - **格式规范**：不同词性之间必须用 " | " 隔开，同一词性下的多个意思用 "；" 隔开。
   - **标杆示例**：
     * 示例 1 (inform)："v. 通知，告知；为…提供依据，影响（决策等）；告发 (inform on)；赋予特征 | n. 信息提供者"
     * 示例 2 (address)："v. 解决，处理；向…发表演说；称呼 | n. 地址；演讲"
     * 示例 3 (project)："n. 项目，工程 | v. 预测，预计（Task 1核心）；投射"
     * 示例 4 (figure)："n. 数字，数据；图表；人物 | v. 认为，认定；计算 (figure out)"
     * 示例 5 (account)："n. 账户；描述，解释 | v. 占比，解释 (account for)；认为是"
6. "englishDefinition": 简明精准的英文学术释义。
7. "synonyms"（及 "paraphrasing"）: 2~3 个高分雅思同义替换词（字符串数组）。
8. "exampleSentence": 一句地道的雅思学术写作（Task 1 或 Task 2）真题风格英文例句，必须包含该单词或短语。
9. "exampleTranslation": 对应的精准中文翻译。

请严格返回如下 JSON 格式：
{
  "cards": [
    {
      "word": "inform",
      "phonetic": "/ɪnˈfɔːm/",
      "pos": "v.",
      "partOfSpeech": "v.",
      "meaning": "通知，告知；影响；提供依据",
      "chineseMeaning": "通知，告知；影响；提供依据",
      "fullMeaning": "v. 通知，告知 (inform sb of sth)；为…提供依据，影响（决策或态度）；检举，告发 (inform on)；赋予特征",
      "englishDefinition": "To give someone facts or information; to influence or give an essential quality to.",
      "synonyms": ["notify", "apprise", "influence"],
      "paraphrasing": ["notify", "apprise", "influence"],
      "exampleSentence": "Scientific research should directly inform environmental policy-making.",
      "exampleTranslation": "科学研究应当直接为环境政策制定提供依据。"
    }
  ]
}`;

  const userLines = parsedEntries.map((entry) =>
    entry.userCustomMeaning
      ? `英文单词: "${entry.englishWord}" | 用户指定优先中文含义: "${entry.userCustomMeaning}"（请将该含义排在 meaning 与 fullMeaning 最前面，同时输出 15~20字内的精简版 meaning 和包含所有常用词性、熟词僻义与固定搭配的完整版 fullMeaning）`
      : `英文单词: "${entry.englishWord}"（请同时输出 15~20字内的精简版 meaning，以及按“词性1 义项1；义项2 | 词性2 义项1；义项2”格式完整详列的 fullMeaning）`
  );

  const requestBody: Record<string, unknown> = {
    model: targetModel,
    messages: [
      { role: 'system', content: systemPrompt },
      {
        role: 'user',
        content: `请严格按《雅思学术双解词典》全词性、全义项标准，为以下词条生成 JSON：\n${userLines.join('\n')}`,
      },
    ],
    stream: false,
  };

  let response: Response;
  try {
    response = await fetch(targetEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify(requestBody),
    });
  } catch (err) {
    throw new Error(
      `网络请求失败，无法连接到 DeepSeek 接口 (${
        err instanceof Error ? err.message : 'Network Error'
      })`
    );
  }

  if (!response.ok) {
    let errorDetail = `HTTP ${response.status}`;
    try {
      const errJson = await response.json();
      errorDetail =
        errJson?.error?.message || errJson?.message || errorDetail;
    } catch {
      // ignore
    }
    throw new Error(`DeepSeek 添词请求失败 (${errorDetail})`);
  }

  const data = await response.json();
  const rawText: string = data?.choices?.[0]?.message?.content || '';
  if (!rawText) {
    throw new Error('DeepSeek 返回内容为空，请重试。');
  }

  let parsed: Record<string, any>;
  try {
    parsed = extractAndParseJson(rawText);
  } catch {
    throw new Error('DeepSeek 返回的词汇 JSON 解析失败，请重试。');
  }

  const rawCards = Array.isArray(parsed?.cards) ? parsed.cards : [];
  if (rawCards.length === 0) {
    throw new Error('未能生成有效的词汇卡片，请检查输入的英文单词。');
  }

  return rawCards
    .map((item: any, idx: number) => {
      // Strip any accidental Chinese characters from word
      const rawWord = String(item?.word || parsedEntries[idx]?.englishWord || '')
        .replace(/[\u4e00-\u9fff]+.*$/, '')
        .trim();
      if (!rawWord) return null;

      const matchedInput =
        parsedEntries.find(
          (e) => e.englishWord.toLowerCase() === rawWord.toLowerCase()
        ) || parsedEntries[idx];

      const isPhrase = rawWord.includes(' ');
      const rawPhonetic = String(item?.phonetic || '').trim();
      const phonetic =
        /academic|phrase|collocation|expr/i.test(rawPhonetic) || isPhrase
          ? ''
          : rawPhonetic;
      const rawPos = String(item?.pos || item?.partOfSpeech || '').trim();
      const partOfSpeech =
        !rawPos || /^(acad\.|expr\.)$/i.test(rawPos)
          ? isPhrase
            ? 'phrase'
            : 'n.'
          : rawPos;

      const rawMeaningStr = String(
        item?.meaning || item?.chineseMeaning || '核心词汇'
      ).trim();
      const rawFullMeaningStr = String(item?.fullMeaning || '').trim();

      let conciseMeaning =
        rawMeaningStr.includes('|') || rawMeaningStr.length > 22
          ? deriveConciseMeaning(rawMeaningStr)
          : rawMeaningStr;

      let fullMeaning =
        rawFullMeaningStr ||
        (rawMeaningStr.includes('|') || rawMeaningStr.length > 22
          ? rawMeaningStr
          : `${partOfSpeech} ${rawMeaningStr}`);

      // Ensure user's custom Chinese meaning is placed at the very front if not already present
      const customMeaning = matchedInput?.userCustomMeaning?.trim();
      if (customMeaning) {
        if (!conciseMeaning.includes(customMeaning)) {
          conciseMeaning = deriveConciseMeaning(
            `${customMeaning}；${conciseMeaning}`
          );
        }
        if (!fullMeaning.includes(customMeaning)) {
          fullMeaning = `${customMeaning}；${fullMeaning}`;
        }
      }

      const rawSyns = Array.isArray(item?.synonyms)
        ? item.synonyms
        : Array.isArray(item?.paraphrasing)
        ? item.paraphrasing
        : [];
      const cleanSyns = rawSyns
        .map((s: any) => String(s).trim())
        .filter(Boolean);

      return {
        word: rawWord,
        phonetic,
        partOfSpeech,
        meaning: conciseMeaning,
        chineseMeaning: conciseMeaning,
        fullMeaning,
        englishDefinition: String(
          item?.englishDefinition || 'High-frequency IELTS academic expression.'
        ).trim(),
        topicTag:
          targetCategory === 'task1'
            ? 'Task 1 核心词'
            : targetCategory === 'task2'
            ? 'Task 2 学术词'
            : 'Academic Writing',
        paraphrasing: cleanSyns,
        synonyms: cleanSyns,
        exampleSentence: String(
          item?.exampleSentence ||
            `This concept plays a vital role in modern society (${rawWord}).`
        ).trim(),
        exampleTranslation: String(item?.exampleTranslation || '').trim(),
        isCustom: true,
        fromWriting: targetCategory === 'writing',
        vocabCategory: targetCategory,
      } as Omit<VocabularyCard, 'id' | 'reviewCount' | 'status'>;
    })
    .filter(
      (
        c: Omit<VocabularyCard, 'id' | 'reviewCount' | 'status'> | null
      ): c is Omit<VocabularyCard, 'id' | 'reviewCount' | 'status'> => c !== null
    );
}
