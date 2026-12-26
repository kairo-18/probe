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

export function fixPrompt(world: MockWorld, id: string): string {
  const { session, finding } = findFinding(world, id);
  const projectName = world.projects.find((project) => project.id === session.projectId)?.name;
  const startingPoint = finding.where ? ' Start in ' + finding.where + '.' : '';
  return `Fix this bug in ${projectName}.${startingPoint}\nAdd a regression test, then run \`probe verify ${finding.label}\` to replay it.\n\n${toMarkdown(world, id)}`;
}

function toMarkdown(world: MockWorld, id: string): string {
  const { session, finding } = findFinding(world, id);
  return `## ${finding.title}

Severity: ${finding.severity}
Status: ${finding.verification} (${finding.runsText})
Where: ${finding.path}

### Steps
${finding.steps.map((step, index) => `${index + 1}. ${step}`).join('\n')}

### Expected
${finding.expected}

### Actual
${finding.actual}

### Evidence
${finding.evidence.map((line) => '- `' + line + '`').join('\n')}

Recording: probe://${session.id}?t=${Math.round(finding.t / 1000)}`;
}

function toExportedJson(world: MockWorld, id: string) {
  const { title, severity, verification, path, expected, actual, steps, evidence, where } = findFinding(
    world,
    id,
  ).finding;
  return { title, severity, status: verification, path, expected, actual, steps, evidence, source: where };
}

function toPlaywrightStub(world: MockWorld, id: string): string {
  const { session, finding } = findFinding(world, id);
  return `test(${JSON.stringify(finding.title)}, async ({ page }) => {
  await page.goto(${JSON.stringify(session.url + finding.path)});
${finding.steps.map((step) => '  // ' + step).join('\n')}
  // Expect: ${finding.expected}
});`;
}
