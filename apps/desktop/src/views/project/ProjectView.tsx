import type { Project } from '@probe/contract';
import { EmptyState } from '../../components/EmptyState.tsx';
import { useTabs } from '../../components/useTabs.ts';
import { bareUrl } from '../../lib/format.ts';
import { data } from '../../state/data-store.ts';
import { startSessionFor } from '../../state/form.ts';
import { isCurrentBug } from '../../state/project-overview.ts';
import { useStore } from '../../state/store.ts';
import { ui } from '../../state/ui.ts';
import { ProjectBugs } from './ProjectBugs.tsx';
import { RegressionChecks } from './RegressionChecks.tsx';

const TAB_IDS = ['bugs', 'checks'] as const;
const TAB_NAMES = { bugs: 'Bugs', checks: 'Regression checks' };

/** Not in the design: what all runs of a project found, and the checks that guard its fixes. */
export function ProjectView({ project }: { project: Project }) {
  const selectedTab = useStore(ui, (state) => state.projectTab);
  const overview = useStore(data, (state) => state.overviews[project.id]);
  const tabs = useTabs(TAB_IDS, selectedTab, (projectTab) => ui.set({ projectTab }), 'project');
  if (!overview) return <EmptyState>Loading the project</EmptyState>;
  const counts = { bugs: overview.bugs.filter(isCurrentBug).length, checks: overview.checks.length };
  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
      <div style={{ maxWidth: 940, padding: '26px 28px 60px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 12px', alignItems: 'center' }}>
          <div style={{ flex: '1 1 260px', minWidth: 0 }}>
            <h2 className="e" style={{ margin: 0, fontSize: 19, fontWeight: 600, letterSpacing: '-0.01em' }}>
              {project.name}
            </h2>
            <span className="m" style={{ color: 'var(--tx3)' }}>
              {bareUrl(project.url)}
            </span>
          </div>
          <button className="b" onClick={() => ui.set({ dialog: { mode: 'project', id: project.id } })}>
            Edit project
          </button>
          <button className="b p" onClick={() => startSessionFor(project)}>
            New session
          </button>
        </div>
        <div {...tabs.list} aria-label="Project sections" style={{ display: 'flex', gap: 2, margin: '18px 0 0 -8px' }}>
          {TAB_IDS.map((id) => (
            <button
              key={id}
              {...tabs.tab(id)}
              className={'g' + (selectedTab === id ? ' on' : '')}
              style={{ padding: '0 10px', fontWeight: 500 }}
            >
              {TAB_NAMES[id]}{' '}
              <span className="m" style={{ color: 'var(--tx3)' }}>
                {counts[id]}
              </span>
            </button>
          ))}
        </div>
        <div {...tabs.panel}>
          {selectedTab === 'bugs' ? (
            <ProjectBugs bugs={overview.bugs} />
          ) : (
            <RegressionChecks projectId={project.id} checks={overview.checks} />
          )}
        </div>
      </div>
    </div>
  );
}
