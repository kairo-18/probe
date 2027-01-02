import type { ExportFormat } from '@probe/contract';
import { findFinding, type MockWorld } from './mock-world.ts';

/** The same texts as the engine writes, without its escaping: the mock's data is known. */
export function exportText(world: MockWorld, ids: string[], format: ExportFormat): string {
  switch (format) {
    case 'JSON':
      return JSON.stringify(
        ids.map((id) => toExportedJson(world, id)),
        null,
        2,
      );
    case 'Playwright stub':
      return ids.map((id) => toPlaywrightStub(world, id)).join('\n\n');
    case 'Markdown':
      return ids.map((id) => toMarkdown(world, id)).join('\n\n---\n\n');
  }
}

export function fixPrompt(world: MockWorld, ids: string[]): string {
  const items = ids.map((id) => findFinding(world, id));
  const { session, finding } = items[0]!;
  const projectName = world.projects.find((project) => project.id === session.projectId)?.name;
  if (items.length === 1) {
    const startingPoint = finding.where ? ' Start in ' + finding.where + '.' : '';
    return `Fix this bug in ${projectName}.${startingPoint}\nAdd a regression test, then run \`probe verify ${finding.label}\` to replay it.\n\n${toMarkdown(world, finding.id)}`;
  }
  const verifyLines = items.map((item) => `- \`probe verify ${item.finding.label}\``);
  const reports = items.map((item) => toMarkdown(world, item.finding.id)).join('\n\n---\n\n');
  return `Fix these ${items.length} bugs in ${projectName}. Add regression tests, then verify each fix by running:\n${verifyLines.join('\n')}\n\n${reports}`;
}

function toMarkdown(world: MockWorld, id: string): string {
  const { session, finding } = findFinding(world, id);
  return `## ${finding.title}

Severity: ${finding.severity}
Status: ${finding.verification} (${finding.runsText})${finding.verificationNote ? '\nReplay: ' + finding.verificationNote : ''}
Where: ${finding.path}

### Steps
${finding.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}${finding.shorterSteps ? '\n\n### Shorter replay\n' + finding.shorterSteps.join('\n') : ''}

### Expected
${finding.expected}

### Actual
${finding.actual}

### Evidence
${finding.evidence.map((line) => '- `' + line + '`').join('\n')}

Recording: probe://${session.id}?t=${Math.round(finding.t / 1000)}`;
}

function toExportedJson(world: MockWorld, id: string) {
  const { finding } = findFinding(world, id);
  const { title, severity, verification, path, expected, actual, steps, evidence, where } = finding;
  return {
    title,
    severity,
    status: verification,
    replays: finding.replays,
    verificationNote: finding.verificationNote,
    path,
    expected,
    actual,
    steps,
    shorterSteps: finding.shorterSteps,
    evidence,
    source: where,
  };
}

function toPlaywrightStub(world: MockWorld, id: string): string {
  const { session, finding } = findFinding(world, id);
  return `test(${JSON.stringify(finding.title)}, async ({ page }) => {
  await page.goto(${JSON.stringify(session.url + finding.path)});
  // ${finding.verification} (${finding.runsText})
${[...finding.steps, ...(finding.shorterSteps ? ['Shorter replay', ...finding.shorterSteps] : [])].map((step) => '  // ' + step).join('\n')}
  // Expect: ${finding.expected}
});`;
}
