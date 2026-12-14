const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const esbuild = require('esbuild');

const evaluationBundle = esbuild.buildSync({
  entryPoints: ['src/lib/geminiEvaluator.ts'],
  bundle: true,
  write: false,
  platform: 'node',
  format: 'cjs',
}).outputFiles[0].text;

function mockEvaluator(output) {
  const content = typeof output === 'string' ? output : JSON.stringify(output);
  const requests = [];
  const module = { exports: {} };

  vm.runInNewContext(evaluationBundle, {
    module,
    require,
    console: { log() {} },
    fetch: async (_url, request) => {
      requests.push(JSON.parse(request.body));
      return {
        ok: true,
        json: async () => ({ choices: [{ message: { content } }] }),
      };
    },
  });

  return {
    requests,
    evaluate: (overrides = {}) =>
      module.exports.evaluateIeltsWriting({
        taskType: 'task2',
        prompt: 'Should cities make public transport free? Give reasons for your answer.',
        essay: 'Free public transport can help passengers get to work without a car. The cost to local governments is a real concern, so cities should introduce it gradually.',
        apiKey: 'test-only',
        ...overrides,
      }),
  };
}

const dimensions = {
  taOrTr: { score: 7 },
  cc: { score: 8 },
  lr: { score: 8 },
  gra: { score: 8 },
};

test('Task 2 sends the relevant rubric and calculates the band from all four scores', async () => {
  const grader = mockEvaluator({
    overallBand: 6,
    dimensions,
    paragraphReviews: [{ originalText: 'A paragraph from the candidate.' }],
  });

  const report = await grader.evaluate({ model: 'deepseek-v4-flash' });
  const { model, messages } = grader.requests[0];

  assert.equal(model, 'deepseek-v4-flash');
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /TR（任务回应度）/);
  assert.doesNotMatch(messages[0].content, /TA（任务完成度）|"score"\s*:\s*\d/);
  assert.equal(messages[1].role, 'user');
  assert.match(messages[1].content, /最低要求 250 words/);
  assert.equal(report.dimensions.taOrTr.score, 7);
  assert.equal(report.overallBand, 8);
  assert.equal(report.paragraphReviews[0].originalText, 'A paragraph from the candidate.');
});

test('Task 1 scores the available text and identifies the absence of chart evidence', async () => {
  const grader = mockEvaluator({ dimensions, category: 'mixed', chartType: '组合图' });
  const report = await grader.evaluate({
    taskType: 'task1',
    prompt: 'The table and pie chart below describe bookings in Harbor County.',
  });

  const [system, user] = grader.requests[0].messages;
  assert.match(system.content, /TA（任务完成度）/);
  assert.match(system.content, /说明哪些内容无法核对/);
  assert.doesNotMatch(system.content, /TR（任务回应度）/);
  assert.match(user.content, /最低要求 150 words/);
  assert.match(user.content, /未提供可供核对的题图或参考数据/);
  assert.equal(report.chartType, '组合图');
});

test('legacy criterion fields and half bands still produce a single rounded score', async () => {
  const grader = mockEvaluator({
    trTa: { band: '5.5' },
    cc: { band: 6 },
    lr: { band: 6.5 },
    gra: { band: 7 },
  });
  const report = await grader.evaluate();

  assert.equal(report.dimensions.taOrTr.score, 5.5);
  assert.equal(report.overallBand, 6.5);
});

test('missing and invalid criterion scores are rejected instead of generating a result', async () => {
  await assert.rejects(mockEvaluator({ overallBand: 6 }).evaluate(), /四项评分缺失或无效/);

  for (const score of [null, '', 'unknown', true, -1, 9.5, 7.25]) {
    const grader = mockEvaluator({ dimensions: { ...dimensions, gra: { score } } });
    await assert.rejects(grader.evaluate(), /四项评分缺失或无效/);
  }

  await assert.rejects(mockEvaluator('').evaluate(), /内容为空/);
});
