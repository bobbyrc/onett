import { useProjects } from '../queries';
import { Field } from './Field';
import { Button } from './Button';

/** A project picker. An empty value means "all projects" when includeAll is set. */
export function ProjectSelect({
  value,
  onChange,
  includeAll = true,
  label = 'Project',
  showLoadError = false,
}: {
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean;
  label?: string;
  /** Show a retry affordance when project choices fail to load. */
  showLoadError?: boolean;
}) {
  const projects = useProjects();
  const names = (projects.data ?? []).map((p) => p.name);
  return (
    <>
      <Field label={label}>
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {includeAll ? <option value="">All projects</option> : null}
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
          {value && !names.includes(value) ? <option value={value}>{value}</option> : null}
        </select>
      </Field>
      {showLoadError && projects.isError ? (
        <p className="muted" role="status">
          Could not load projects. <Button onClick={() => void projects.refetch()}>Try again</Button>
        </p>
      ) : null}
    </>
  );
}
