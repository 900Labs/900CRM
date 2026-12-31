import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { evaluate, summarize } from './metrics.mjs';

export default class ResourceReporter {
  samples = [];

  onTestEnd(_test, result) {
    if (result.status !== 'passed') return;
    for (const attachment of result.attachments) {
      if (attachment.name === 'low-resource') this.samples.push(JSON.parse(attachment.body.toString()));
    }
  }

  onEnd(result) {
    if (result.status !== 'passed') return;
    try {
      const medians = summarize(this.samples);
      const path = 'dist/low-resource/results.json';
      const source = process.env.LOW_RESOURCE_BASELINE || path;
      const previous = existsSync(source) ? JSON.parse(readFileSync(source, 'utf8')) : null;
      const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
      const revision = git('rev-parse', 'HEAD');
      const modified = Boolean(git('status', '--porcelain', '--', 'apps', 'e2e', 'scripts/low-resource', 'playwright.low-resource.config.ts', 'package*.json'));
      const report = {
        version: 1, revision, modified, platform: process.platform, arch: process.arch, browser: this.samples[0].browser,
        medians, samples: this.samples,
      };
      const { warnings, compared } = evaluate(report, previous);
      const baseline = compared ? previous.revision + (previous.modified ? ' (local changes)' : '') : null;
      mkdirSync('dist/low-resource', { recursive: true });
      writeFileSync(path, JSON.stringify({ ...report, compared, baseline, warnings }, null, 2) + '\n');

      const message = compared ? `Compared ${compared} medians to ${baseline}.` : 'No compatible previous measurements. Captured a baseline.';
      const table = ['| CPU / fixture | Open (ms) | Bulk filter (ms) | Whole query (ms) | Last key (ms) | Scroll step p95 (ms) | JS heap (MB) |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |', ...Object.entries(medians).map(([name, row]) =>
          `| ${name} | ${row.renderMs} | ${row.filterMs ?? 'n/a'} | ${row.wholeQueryMs ?? 'n/a'} | ${row.typedFilterMs ?? 'n/a'} | ${row.scrollStepP95Ms ?? 'n/a'} | ${(row.heapBytes / 1e6).toFixed(2)} |`)];
      console.log(message);
      console.log(table.join('\n'));
      for (const warning of warnings) console.warn(process.env.GITHUB_ACTIONS ? `::warning::${warning}` : `Warning: ${warning}`);
      if (process.env.GITHUB_STEP_SUMMARY) {
        appendFileSync(process.env.GITHUB_STEP_SUMMARY, [
          '### Low-resource browser checks', '', message, '', ...table, '',
          'Medians of three runs with simulated desktop calls. Each scroll step waits for two animation callbacks.',
          'Retained JavaScript heap includes the test fixture. It excludes native memory and does not measure peak usage.',
          '', ...warnings.map((line) => '- ' + line), '',
        ].join('\n'));
      }
    } catch (error) {
      // Playwright otherwise treats a reporter exception as a diagnostic only.
      console.error(error);
      return { status: 'failed' };
    }
  }
}
