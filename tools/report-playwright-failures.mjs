import { existsSync, readFileSync } from 'node:fs';

const reportPath = process.argv[2];
if (!reportPath || !existsSync(reportPath)) {
  console.log(`No Playwright JSON report found at ${reportPath ?? '(no path supplied)'}.`);
  process.exit(0);
}

let report;
try {
  report = JSON.parse(readFileSync(reportPath, 'utf8'));
} catch (error) {
  console.log(`Could not parse Playwright JSON report: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(0);
}

const failures = [];
function summarizeSteps(steps, depth = 0, collected = []) {
  for (const step of steps ?? []) {
    const detail = step.error?.message ? ` — ${step.error.message}` : '';
    collected.push(`${'  '.repeat(depth)}${step.title ?? 'step'}${detail}`);
    summarizeSteps(step.steps, depth + 1, collected);
  }
  return collected;
}
function walk(suites, parentTitles = []) {
  for (const suite of suites ?? []) {
    const titles = suite.title ? [...parentTitles, suite.title] : parentTitles;
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        const finalResult = test.results?.at(-1);
        const expected = test.expectedStatus ?? 'passed';
        if (!finalResult || finalResult.status === expected || finalResult.status === 'skipped') continue;
        failures.push({
          file: spec.file ?? suite.file ?? '',
          title: [...titles, spec.title].filter(Boolean).join(' › '),
          message: [
            finalResult.error?.message,
            finalResult.error?.stack,
            ...summarizeSteps(finalResult.steps).slice(-18)
          ].filter(Boolean).join('\n') || `Expected ${expected}, got ${finalResult.status}.`
        });
      }
    }
    walk(suite.suites, titles);
  }
}
walk(report.suites);

if (failures.length === 0) {
  console.log('Playwright JSON report contains no unexpected final test results.');
  process.exit(0);
}

for (const failure of failures) {
  const message = `${failure.title}: ${failure.message}`
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replaceAll('%', '%25')
    .replaceAll('\r', '%0D')
    .replaceAll('\n', '%0A');
  const file = failure.file ? ` file=${failure.file}` : '';
  console.log(`::error${file} title=Playwright test failure::${message}`);
}
console.log(`Reported ${failures.length} unexpected Playwright test result(s).`);
