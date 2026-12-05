import { useEffect, useState, type ReactNode } from 'react';

export interface ProjectSectionView {
  id: string;
  title: string;
  summary: string;
  content: ReactNode;
  hasProblem: boolean;
}

/** A compact project row whose draft fields are shown only when a subsection is opened. */
export function ProjectEntry({
  name,
  summary,
  focused,
  actions,
  sections,
}: {
  name: string;
  summary: string;
  focused: boolean;
  actions: ReactNode;
  sections: ProjectSectionView[];
}) {
  const firstProblem = sections.find((section) => section.hasProblem)?.id;
  const [opened, setOpened] = useState(focused || Boolean(firstProblem));
  const [open, setOpen] = useState<string[]>(focused ? ['basics'] : firstProblem ? [firstProblem] : []);
  const problemSections = sections.filter((section) => section.hasProblem).map((section) => section.id).join('|');
  useEffect(() => {
    if (problemSections) {
      setOpened(true);
      setOpen((current) => [...new Set([...current, ...problemSections.split('|')])]);
    }
  }, [problemSections]);
  useEffect(() => {
    if (!focused) return;
    const entry = document.getElementById(`config-entry-${name}`);
    if (!entry) return;
    if (window.innerWidth <= 760) {
      const topbar = document.querySelector<HTMLElement>('.topbar');
      const top = entry.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, Math.max(0, top - (topbar?.getBoundingClientRect().height ?? 0) - 44));
    } else {
      entry.scrollIntoView?.({ block: 'start' });
    }
  }, [focused, name]);
  const toggle = (id: string) =>
    setOpen((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);

  return (
    <article className={`card config-entry project-entry${focused ? ' config-entry-focus' : ''}`} id={focused ? `config-entry-${name}` : undefined}>
      <div className="config-entry-head project-entry-head">
        <div className="project-entry-title">
          <span className="config-entry-name">{name}</span>
          <p className="muted small project-entry-summary">{summary}</p>
        </div>
        <span className="row-actions">
          {actions}
          <button type="button" className="link-button" aria-expanded={opened} onClick={() => {
            if (!opened && open.length === 0) setOpen(['basics']);
            setOpened((value) => !value);
          }}>
            {opened ? 'Close' : 'Edit'}
          </button>
        </span>
      </div>
      {opened ? <div className="project-sections">
        {sections.map((section) => {
          const expanded = open.includes(section.id);
          const label = [section.title, section.summary].filter(Boolean).join(' · ');
          return (
            <section className="project-subsection" key={section.id}>
              <h3 className="project-subsection-heading">
                <button
                  type="button"
                  className="project-subsection-toggle"
                  aria-expanded={expanded}
                  onClick={() => toggle(section.id)}
                >
                  <span>{label}</span>
                  {section.hasProblem ? <span className="config-lamp lamp-stop" aria-label="has problems" /> : null}
                </button>
              </h3>
              {expanded ? <div className="project-subsection-content">{section.content}</div> : null}
            </section>
          );
        })}
      </div> : null}
    </article>
  );
}
