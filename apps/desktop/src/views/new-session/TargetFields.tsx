import type { Project } from '@probe/contract';
import { isMac } from '../../bridge.ts';
import { SegmentedControl } from '../../components/controls.tsx';
import { FolderField } from '../../components/FolderField.tsx';
import { bareUrl, isDesktopApp } from '../../lib/format.ts';
import { data } from '../../state/data-store.ts';
import {
  editForm,
  effectiveTargetMode,
  type FormState,
  selectableProjects,
  selectedProject,
} from '../../state/form.ts';
import { useStore } from '../../state/store.ts';
import { FormSection, radioDotStyle } from './FormSection.tsx';

/** What to test: a saved project, a new one, or only an address. */
export function TargetFields({ formState }: { formState: FormState }) {
  const allProjects = useStore(data, (state) => state.projects);
  const projects = selectableProjects(allProjects);
  const mode = effectiveTargetMode(formState, allProjects);
  return (
    <FormSection title="Target" field="target">
      <SegmentedControl
        label="Target type"
        value={mode}
        onSelect={(newMode) => editForm({ mode: newMode })}
        options={[
          { id: 'project', label: 'Project', disabled: !projects.length },
          { id: 'create', label: 'New project' },
          { id: 'url', label: 'URL only' },
          ...(isMac ? [{ id: 'electron' as const, label: 'Electron app' }] : []),
        ]}
      />
      {mode === 'project' && <ProjectList projects={projects} selected={selectedProject(formState, allProjects)} />}
      {mode === 'create' && <NewProjectFields formState={formState} />}
      {mode === 'electron' && <AppField path={formState.appPath} />}
      {mode === 'url' && (
        <UrlField label="Application URL" url={formState.url} invalid={formState.problem?.field === 'target'} />
      )}
    </FormSection>
  );
}

const ProjectList = ({ projects, selected }: { projects: Project[]; selected: Project | undefined }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: 'column',
      border: '1px solid var(--line2)',
      borderRadius: 6,
      overflow: 'hidden',
    }}
  >
    {projects.map((project) => {
      const isSelected = project === selected;
      return (
        <button
          key={project.id}
          type="button"
          className={'r' + (isSelected ? ' on' : '')}
          aria-pressed={isSelected}
          onClick={() => editForm({ projectId: project.id })}
          style={{ borderRadius: 0, display: 'flex', gap: 12, padding: '9px 12px', alignItems: 'center' }}
        >
          <i aria-hidden="true" style={radioDotStyle(isSelected)} />
          <b style={{ fontWeight: 600 }}>{project.name}</b>
          <span className="m e" style={{ flex: 1, color: 'var(--tx3)' }}>
            {isDesktopApp(project.url) ? 'Electron app' : (project.path ?? 'No folder')}
          </span>
          <span className="m" style={{ color: 'var(--tx2)' }}>
            {bareUrl(project.url)}
          </span>
        </button>
      );
    })}
  </div>
);

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? '';

function NewProjectFields({ formState }: { formState: FormState }) {
  const { newName, newPath, newStartCommand, url } = formState;
  const invalidTarget = formState.problem?.field === 'target';
  /** The folder's name is a good name for the project, unless there is one already. */
  const chooseFolder = (path: string) => editForm({ newPath: path, ...(newName ? {} : { newName: folderName(path) }) });
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
      <label className="lb">
        Project name
        <input
          className="in"
          value={newName}
          aria-invalid={invalidTarget && !newName.trim()}
          onChange={(event) => editForm({ newName: event.target.value })}
          placeholder="skerry-kiosk"
        />
      </label>
      <FolderField value={newPath} onChange={chooseFolder} placeholder="~/code/skerry-kiosk" />
      <label className="lb">
        Start command
        <input
          className="in m"
          value={newStartCommand}
          onChange={(event) => editForm({ newStartCommand: event.target.value })}
        />
      </label>
      <UrlField label="App URL" url={url} invalid={invalidTarget && !!newName.trim()} />
    </div>
  );
}

function AppField({ path }: { path: string }) {
  return (
    <>
      <FolderField
        label="Project folder or packaged app"
        canBePackagedApp
        value={path}
        onChange={(appPath) => editForm({ appPath })}
        placeholder="~/code/my-app"
      />
      <span style={{ color: 'var(--tx2)' }}>
        Build the app first. Every tester and every replay gets a new copy with an empty profile, in a hidden window.
        Your own copy and its data are not used.
      </span>
    </>
  );
}

const UrlField = ({ label, url, invalid }: { label: string; url: string; invalid: boolean }) => (
  <label className="lb">
    {label}
    <input
      className="in m"
      value={url}
      aria-invalid={invalid}
      onChange={(event) => editForm({ url: event.target.value })}
    />
  </label>
);
