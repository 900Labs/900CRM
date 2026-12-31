import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluate, summarize } from './metrics.mjs';

const report = {
  version: 1, platform: 'linux', arch: 'x64', browser: 'chromium-1',
  medians: { board: { renderMs: 200, filterMs: 100, scrollStepP95Ms: 30, maxMounted: 10 } },
};

test('flags repeatable slowdowns, ignores tiny timing changes and keeps counts out of timing comparisons', () => {
  const current = { ...report, medians: { board: { renderMs: 250, filterMs: 135, scrollStepP95Ms: 40, maxMounted: 70 } } };
  const result = evaluate(current, report);
  assert.equal(result.compared, 3);
  assert.equal(result.warnings.length, 2);
  assert.match(result.warnings[0], /renderMs.*200 ms/);
  assert.match(result.warnings[1], /scrollStepP95Ms/);
});

test('budget warnings survive missing or incompatible baselines', () => {
  const current = { ...report, medians: { board: { renderMs: 1000, filterMs: 300 } } };
  for (const baseline of [null, { ...report, browser: 'other' }, { ...report, version: 0 }]) {
    const result = evaluate(current, baseline);
    assert.equal(result.compared, 0);
    assert.equal(result.warnings.length, 2);
  }
});

test('a slow whole Contacts query warns even when the last key is fast and the baseline predates it', () => {
  const contacts = (values) => ({ ...report, medians: { '6x/contacts-10000': { typedFilterMs: 80, ...values } } });
  const result = evaluate(contacts({ wholeQueryMs: 300 }), contacts({}));
  assert.equal(result.compared, 1);
  assert.deepEqual(result.warnings, ['6x/contacts-10000 wholeQueryMs 300 ms exceeds the <300 ms goal']);
  assert.deepEqual(evaluate(contacts({ wholeQueryMs: 299 }), contacts({ wholeQueryMs: 280 })), {
    compared: 2, warnings: [],
  });
});

test('Pipeline compares rapid input only to timings that waited for the matching card', () => {
  const pipeline = (values) => ({ ...report, medians: { '4x/pipeline-501': { filterMs: 120, ...values } } });
  const current = pipeline({ wholeQueryMs: 310, typedFilterMs: 160 });
  const legacy = evaluate(current, pipeline({ typedFilterMs: 80 }));
  assert.equal(legacy.compared, 1);
  assert.deepEqual(legacy.warnings, ['4x/pipeline-501 wholeQueryMs 310 ms exceeds the <300 ms goal']);
  const matched = evaluate(current, pipeline({ wholeQueryMs: 290, typedFilterMs: 80 }));
  assert.equal(matched.compared, 3);
  assert.match(matched.warnings[1], /typedFilterMs.*80 ms/);
});

test('Day includes boot and uses the startup target', () => {
  const current = { ...report, medians: {
    '4x/day-10007': { renderMs: 4999 },
    '6x/day-10007': { renderMs: 5000 },
  } };
  assert.deepEqual(evaluate(current).warnings, ['6x/day-10007 renderMs 5000 ms exceeds the <5000 ms goal']);
});

test('flags retained JS heap growth only above both the relative and absolute thresholds', () => {
  const sample = (heapBytes) => ({ ...report, medians: { board: { heapBytes } } });
  assert.equal(evaluate(sample(5_000_000), sample(4_000_000)).warnings.length, 1);
  assert.equal(evaluate(sample(2_900_000), sample(2_000_000)).warnings.length, 0);
  assert.equal(evaluate(sample(11_000_000), sample(10_000_000)).warnings.length, 0);
});

test('requires complete, finite measurements and uses medians', () => {
  const samples = [4, 6].flatMap((rate) =>
    ['contacts-0', 'contacts-10000', 'pipeline-501', 'pipeline-601', 'day-10007'].flatMap((scenario) =>
      [10, 500, 20].map((renderMs) => ({
        browser: 'one', rate, scenario,
        values: { renderMs, filterMs: 100, typedFilterMs: 180, wholeQueryMs: 210, rowsMs: 5, scrollStepP95Ms: 20, longestStepMs: 40, maxMounted: 16, insightCalls: 3, heapBytes: 123 },
      }))));
  assert.equal(summarize(samples)['6x/pipeline-601'].renderMs, 20);
  assert.equal(summarize(samples)['6x/pipeline-601'].wholeQueryMs, 210);
  assert.equal(summarize(samples)['4x/contacts-0'].wholeQueryMs, 210);
  // Validate individual samples even when one bad value would leave the median unchanged.
  for (const scenario of ['contacts-0', 'contacts-10000', 'pipeline-501', 'pipeline-601']) {
    const run = samples.find((s) => s.scenario === scenario);
    for (const invalid of [undefined, 175]) {
      run.values.wholeQueryMs = invalid;
      assert.throws(() => summarize(samples), /Invalid.*wholeQueryMs/);
    }
    run.values.wholeQueryMs = 210;
  }
  assert.throws(() => summarize(samples.filter((s) => s.scenario !== 'day-10007')), /Expected three/);
  assert.throws(() => summarize(samples.slice(1)), /Expected three/);
  assert.throws(() => summarize(samples.map((s) => ({ ...s, values: { ...s.values, heapBytes: 0 } }))), /Invalid.*heapBytes/);
  samples[0].values.filterMs = NaN;
  assert.throws(() => summarize(samples), /Invalid/);
});
