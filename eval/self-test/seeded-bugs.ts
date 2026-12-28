/** A defect put into a copy of Probe: one small change of its source, as a slip of a developer could cause it. */
export interface SeededProbeBug {
  id: string;
  title: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  /** Words that name this bug in a report. */
  keywords: string[];
  /** Relative to apps/desktop. */
  file: string;
  right: string;
  wrong: string;
}

// Frozen before the first live run, see frozen-bugs.json. Never mention them in a prompt.
export const SEEDED_PROBE_BUGS: SeededProbeBug[] = [
  {
    id: 'P1',
    title: 'The number at Dismissed also counts accepted bugs',
    severity: 'Medium',
    keywords: ['dismissed count', 'count', 'counter', 'dismissed'],
    file: 'src/lib/select.ts',
    right: "  dismissed: filterFindings(findings, 'dismissed').length,",
    wrong: "  dismissed: findings.length - filterFindings(findings, 'open').length,",
  },
  {
    id: 'P2',
    title: 'Exporting as Playwright stub gives JSON',
    severity: 'High',
    keywords: ['playwright'],
    file: 'src/state/finding-dialogs.ts',
    right: ".call('finding.export', { ids: dialog.ids, format })",
    wrong: ".call('finding.export', { ids: dialog.ids, format: format === 'Markdown' ? format : 'JSON' })",
  },
  {
    id: 'P3',
    title: 'New sessions do not start with the number of testers from the settings',
    severity: 'High',
    keywords: ['testers', 'default'],
    file: 'src/state/form.ts',
    right: '    testers: formState.testerCount ?? settings.testers,',
    wrong: '    testers: formState.testerCount ?? 3,',
  },
  {
    id: 'P4',
    title: 'The suggestion "Test sign-up" fills in the instructions of another suggestion',
    severity: 'Medium',
    keywords: ['sign-up', 'suggestion', 'starter', 'template', 'start from'],
    file: 'src/views/new-session/FormSections.tsx',
    right: 'onClick={() => startFrom(instructions)}',
    wrong: "onClick={() => startFrom(name === 'Test sign-up' ? STARTERS[0]!.instructions : instructions)}",
  },
  {
    id: 'P5',
    title: 'The command "Help: keyboard shortcuts" opens another part of the settings',
    severity: 'Low',
    keywords: ['shortcut', 'help'],
    file: 'src/state/commands.ts',
    right: "showView('settings', { settingsTab: 'shortcuts' })",
    wrong: "showView('settings', { settingsTab: 'storage' })",
  },
  {
    id: 'P6',
    title: 'The new name of a session is cut after 10 characters',
    severity: 'High',
    keywords: ['renam'],
    file: 'src/app/dialogs/RenameSessionDialog.tsx',
    right: ".call('session.rename', { id: session.id, name: name.trim() })",
    wrong: ".call('session.rename', { id: session.id, name: name.trim().slice(0, 10) })",
  },
  {
    id: 'P7',
    title: 'The Network tab of a replay blanks the whole app',
    severity: 'Critical',
    keywords: ['network', 'blank', 'crash'],
    file: 'src/views/replay/StepInspector.tsx',
    right: "responseBody && 'response\\n' + responseBody]",
    wrong: "responseBody && 'response\\n' + JSON.stringify(JSON.parse(responseBody), null, 2)]",
  },
  {
    id: 'P8',
    title: 'Undo after dismissing a bug does not open it again but accepts it',
    severity: 'High',
    keywords: ['undo'],
    file: 'src/state/findings.ts',
    right: '  void saveTriage(latest, triage);\n  if (ui',
    wrong: "  void saveTriage(latest, latest.triage === 'dismissed' ? 'accepted' : triage);\n  if (ui",
  },
];
