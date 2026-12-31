// Fixed fixtures and profiles make it hard to lose coverage by renaming or skipping a test.
const scenarios = {
  'day-10007': ['rowsMs', 'renderMs'],
  'contacts-0': ['rowsMs', 'renderMs', 'filterMs', 'typedFilterMs', 'wholeQueryMs', 'insightCalls'],
  'contacts-10000': ['rowsMs', 'renderMs', 'filterMs', 'typedFilterMs', 'wholeQueryMs', 'insightCalls'],
  'pipeline-501': ['renderMs', 'filterMs', 'typedFilterMs', 'wholeQueryMs', 'scrollStepP95Ms', 'longestStepMs', 'maxMounted'],
  'pipeline-601': ['renderMs', 'filterMs', 'typedFilterMs', 'wholeQueryMs', 'scrollStepP95Ms', 'longestStepMs', 'maxMounted'],
};

export function summarize(samples) {
  const groups = {};
  for (const rate of [4, 6]) {
    for (const [scenario, metrics] of Object.entries(scenarios)) {
      const key = `${rate}x/${scenario}`;
      const runs = samples.filter((s) => s.scenario === scenario && s.rate === rate);
      if (runs.length !== 3) throw new Error(`Expected three samples for ${key}, got ${runs.length}`);
      if (metrics.includes('wholeQueryMs') && runs.some(({ values }) => values.wholeQueryMs < values.typedFilterMs)) {
        throw new Error(`Invalid ${key} wholeQueryMs shorter than the last key`);
      }
      groups[key] = {};
      for (const metric of [...metrics, 'heapBytes']) {
        const values = runs.map((s) => s.values[metric]);
        if (!values.every((n) => Number.isFinite(n) && n > 0)) throw new Error(`Invalid ${key} ${metric}`);
        groups[key][metric] = Math.round(values.sort((a, b) => a - b)[1] * 10) / 10;
      }
    }
  }
  const expected = Object.keys(scenarios).length * 2 * 3;
  if (samples.length !== expected || !samples[0].browser || samples.some((s) => s.browser !== samples[0].browser)) {
    throw new Error(`Expected ${expected} samples from a single Chromium version`);
  }
  return groups;
}

export function evaluate(current, previous) {
  const warnings = [];
  const comparable = previous && ['version', 'platform', 'arch', 'browser'].every((k) => current[k] === previous[k]);
  let compared = 0;
  for (const [key, metrics] of Object.entries(current.medians)) {
    for (const [name, value] of Object.entries(metrics)) {
      const heap = name === 'heapBytes';
      if (!heap && !name.endsWith('Ms')) continue;
      const format = (n) => heap ? `${(n / 1e6).toFixed(2)} MB` : `${n} ms`;
      const label = `${key} ${name} ${format(value)}`;
      // Day measures first use of the default screen, separately from workspace targets.
      const target = {
        renderMs: key.endsWith('/day-10007') ? 5000 : 1000,
        filterMs: 300, typedFilterMs: 300, wholeQueryMs: 300,
      }[name];
      if (target && value >= target) warnings.push(`${label} exceeds the <${target} ms goal`);
      const before = comparable && previous.medians?.[key]?.[name];
      if (!Number.isFinite(before) || before <= 0) continue;
      // Older Pipeline clocks stopped at the updated total, before checking the card.
      if (name === 'typedFilterMs' && key.includes('/pipeline-')
        && !Number.isFinite(previous.medians[key].wholeQueryMs)) continue;
      compared++;
      const noiseFloor = heap ? 1_000_000 : name === 'scrollStepP95Ms' || name === 'longestStepMs' ? 10 : 50;
      if (value >= before * 1.25 && value - before >= noiseFloor) {
        warnings.push(`${label} was ${format(before)} (+${Math.round((value / before - 1) * 100)}%)`);
      }
    }
  }
  return { compared, warnings };
}
