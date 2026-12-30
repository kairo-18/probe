import { type ChangeEvent, type FormEvent, useEffect, useState } from 'react';
import type { Project } from '@probe/contract';
import { client, messageOf } from '../../api/client.ts';
import { FolderField } from '../../components/FolderField.tsx';
import { ModalOverlay } from '../../components/ModalOverlay.tsx';
import { isAndroidUrl } from '../../lib/android.ts';
import { data } from '../../state/data-store.ts';
import { bareUrl, isDesktopApp } from '../../lib/format.ts';
import { closeDialog } from '../../state/finding-dialogs.ts';
import { useStore } from '../../state/store.ts';
import { showToast } from '../../state/ui.ts';
import { DIALOG_STYLE, DialogFooter, DialogTitle } from './DialogParts.tsx';

interface ProjectValues {
  name: string;
  path: string;
  startCommand: string;
  url: string;
}

export function ProjectDialog({ id }: { id: string }) {
  const project = useStore(data, (state) => state.projects.find((candidate) => candidate.id === id));
  useEffect(() => {
    if (!project) closeDialog();
  }, [project]);
  return project ? <ProjectForm project={project} /> : null;
}

function ProjectForm({ project }: { project: Project }) {
  const { id } = project;
  /** Only its name can change. A desktop app at another place, or with another package or signer, is another project. */
  const isDesktop = isDesktopApp(project.url);
  const isAndroid = isAndroidUrl(project.url);
  const hasOnlyName = isDesktop || isAndroid;
  const [values, setValues] = useState<ProjectValues>({
    name: project.name,
    path: project.path ?? '',
    startCommand: project.startCommand ?? '',
    url: project.url,
  });
  const [error, setError] = useState('');
  /** Removing takes two clicks. */
  const [isRemovalConfirmed, setRemovalConfirmed] = useState(false);

  const inputProps = (field: keyof ProjectValues) => ({
    value: values[field],
    onChange: (event: ChangeEvent<HTMLInputElement>) => {
      setError('');
      setValues({ ...values, [field]: event.target.value });
    },
  });
  const showFailure = (failure: unknown) => setError(messageOf(failure));

  const save = (event: FormEvent) => {
    event.preventDefault();
    const problem = hasOnlyName ? findNameProblem(values) : findProblem(values);
    if (problem) return setError(problem);
    client()
      .call('project.update', { id, patch: hasOnlyName ? { name: values.name.trim() } : toPatch(values) })
      .then((saved) => {
        data.set(({ projects }) => ({
          projects: projects.map((candidate) => (candidate.id === id ? saved : candidate)),
        }));
        closeDialog();
        showToast('Project saved.');
      }, showFailure);
  };
  const remove = () => {
    if (!isRemovalConfirmed) return setRemovalConfirmed(true);
    client()
      .call('project.remove', { id })
      .then(() => {
        data.set(({ projects }) => ({ projects: projects.filter((candidate) => candidate.id !== id) }));
        closeDialog();
        showToast('Project removed from Probe. Its folder was not touched.');
      }, showFailure);
  };
  return (
    <ModalOverlay label="Edit project" onClose={closeDialog} maxWidth={640} style={DIALOG_STYLE}>
      <DialogTitle>Edit project</DialogTitle>
      <form onSubmit={save} style={{ display: 'contents' }}>
        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}
        >
          <label className="lb">
            Project name
            <input data-focus className="in" {...inputProps('name')} />
          </label>
          {isDesktop && (
            <label className="lb">
              Electron app
              <input className="in m" value={bareUrl(project.url)} readOnly />
            </label>
          )}
          {!hasOnlyName && (
            <>
              <FolderField value={values.path} onChange={(path) => setValues({ ...values, path })} />
              <label className="lb">
                Start command
                <input className="in m" {...inputProps('startCommand')} />
              </label>
              <label className="lb">
                App URL
                <input className="in m" {...inputProps('url')} />
              </label>
            </>
          )}
        </div>
        {error && (
          <div role="alert" style={{ color: 'var(--warn)' }}>
            {error}
          </div>
        )}
        <DialogFooter
          hint={
            <button
              type="button"
              className="g"
              onClick={remove}
              style={{ marginLeft: -6, color: isRemovalConfirmed ? 'var(--warn)' : undefined }}
            >
              {isRemovalConfirmed ? 'Remove it with its sessions?' : 'Remove project'}
            </button>
          }
        >
          <button type="button" className="b" onClick={closeDialog}>
            Cancel
          </button>
          <button className="b p" type="submit">
            Save
          </button>
        </DialogFooter>
      </form>
    </ModalOverlay>
  );
}

const findNameProblem = ({ name }: ProjectValues): string => (name.trim() ? '' : 'Name the project.');

function findProblem(values: ProjectValues): string {
  const { url } = values;
  const nameProblem = findNameProblem(values);
  if (nameProblem) return nameProblem;
  if (!/^https?:\/\/[^\s/]+/.test(url.trim())) return 'Enter a full URL, such as http://localhost:3000.';
  return '';
}

const toPatch = ({ name, path, startCommand, url }: ProjectValues) => ({
  name: name.trim(),
  path: path.trim() || null,
  startCommand: startCommand.trim() || null,
  url: url.trim().replace(/\/$/, ''),
});
