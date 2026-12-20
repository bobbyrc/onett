// The navigation model: five sections, each with the pages it holds. The top bar (a tab bar on a
// phone) shows the sections; a second row shows the pages of the section you are in. Every page
// keeps its own URL, so a section is only a way to group links (docs/design/redesign.md).

export interface NavPage {
  to: string;
  label: string;
  /** Count shown on the link: approvals waiting for a decision, or blocked tasks. */
  count?: 'approvals' | 'blocked';
  /** Only an owner sees it. */
  admin?: boolean;
}

export interface NavSection {
  label: string;
  pages: NavPage[];
}

export const SECTIONS: NavSection[] = [
  {
    label: 'Inbox',
    pages: [
      { to: '/', label: 'Inbox' },
      { to: '/approvals', label: 'Approvals', count: 'approvals' },
    ],
  },
  {
    label: 'Work',
    pages: [
      { to: '/tasks', label: 'Tasks', count: 'blocked' },
      { to: '/goals', label: 'Goals' },
      { to: '/runs', label: 'Runs' },
      { to: '/projects', label: 'Projects' },
    ],
  },
  { label: 'Chat', pages: [{ to: '/chat', label: 'Chat' }] },
  {
    label: 'Operations',
    pages: [
      { to: '/deploys', label: 'Deploys' },
      { to: '/signals', label: 'Signals' },
      { to: '/friction', label: 'Friction' },
      { to: '/loops', label: 'Loops' },
      { to: '/triggers', label: 'Triggers' },
    ],
  },
  {
    label: 'Settings',
    pages: [
      { to: '/agents', label: 'Agents' },
      { to: '/config', label: 'Config' },
      { to: '/users', label: 'Users', admin: true },
    ],
  },
];

/** Whether `pathname` is the page at `to` or something under it (/tasks/123 is under /tasks). */
export function isUnder(pathname: string, to: string): boolean {
  return to === '/' ? pathname === '/' : pathname === to || pathname.startsWith(`${to}/`);
}

/** The section a path belongs to; Inbox for a path no section knows, since that is where it redirects. */
export function sectionFor(pathname: string): NavSection {
  return SECTIONS.find((section) => section.pages.some((page) => isUnder(pathname, page.to))) ?? SECTIONS[0];
}
