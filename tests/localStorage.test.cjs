const assert = require('node:assert/strict');
const { test } = require('node:test');
const vm = require('node:vm');
const esbuild = require('esbuild');

const hookBundle = esbuild.buildSync({
  entryPoints: ['src/hooks/useLocalStorage.ts'],
  bundle: true,
  external: ['react'],
  platform: 'node',
  format: 'cjs',
  write: false,
}).outputFiles[0].text;

function mountStorageHook() {
  let savedValue = '["older"]';
  let renderedValue;
  let writeError;
  const updates = [];
  const react = {
    useState: (initialize) => {
      renderedValue = initialize();
      return [renderedValue, (update) => updates.push(update)];
    },
    useRef: (current) => ({ current }),
    useCallback: (callback) => callback,
    useEffect: () => {},
  };

  const context = vm.createContext({
    module: { exports: {} },
    require: (name) => {
      assert.equal(name, 'react');
      return react;
    },
    DOMException,
    window: {
      localStorage: {
        getItem: () => savedValue,
        setItem: (_, nextValue) => {
          if (writeError) throw writeError;
          savedValue = nextValue;
        },
      },
    },
  });

  vm.runInContext(hookBundle, context);
  vm.runInContext('globalThis.write = module.exports.useLocalStorage("history", [])[1];', context);

  return {
    run: (expression) => vm.runInContext(expression, context),
    saved: () => savedValue,
    blockWrites: (error) => { writeError = error; },
    render: () => {
      for (const update of updates.splice(0)) renderedValue = update(renderedValue);
      return JSON.stringify(renderedValue);
    },
  };
}

test('a rejected write leaves the history and queued render intact and can be retried', () => {
  const storage = mountStorageHook();
  storage.blockWrites(new DOMException('Storage full', 'QuotaExceededError'));

  const rejected = storage.run('write((previous) => [...previous, "new"])');
  assert.equal(rejected.ok, false);
  assert.equal(rejected.reason, 'quota');
  assert.equal(storage.saved(), '["older"]');
  assert.equal(storage.render(), '["older"]');

  storage.blockWrites(undefined);
  const retried = storage.run('write((previous) => [...previous, "new"])');
  assert.equal(retried.ok, true);
  assert.equal(storage.saved(), '["older","new"]');
  assert.equal(storage.render(), '["older","new"]');
});

test('successive writes use the latest committed value before React renders again', () => {
  const storage = mountStorageHook();

  assert.equal(storage.run('write((previous) => [...previous, "first"]).ok'), true);
  assert.equal(storage.run('write((previous) => [...previous, "second"]).ok'), true);
  assert.equal(storage.saved(), '["older","first","second"]');
  assert.equal(storage.render(), storage.saved());
});
