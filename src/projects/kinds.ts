/**
 * The three departments a project can use, mixed freely (an app plus its pre-launch marketing).
 * Apps, websites, AI and animation share the Build tools; ads, UGC and clips share Marketing.
 * What's ticked decides which tabs the project shows. Nothing ticked shows everything.
 */
export type Kind = 'build' | 'marketing' | 'books';

export const KINDS: Record<Kind, { label: string; blurb: string; color: string; services: string[]; tabs: string[] }> = {
  build: {
    label: 'Build', blurb: 'Apps, websites, software, AI and animation', color: '#5ab8ff',
    services: ['Mobile app', 'Website', 'Software', 'AI automation', 'Animation & 3D'],
    tabs: ['board', 'sprints', 'calendar', 'files'],
  },
  marketing: {
    label: 'Marketing', blurb: 'Ads, UGC, clips and social growth', color: '#ff9a6b',
    services: ['Clips', 'Ads', 'UGC', 'Social growth', 'Podcast'],
    tabs: ['content', 'calendar', 'files'],
  },
  books: {
    label: 'Books', blurb: 'Ghostwriting, editing, covers and publishing', color: '#a8f0d6',
    services: ['Ghostwriting', 'Editing', 'Cover', 'Audiobook', 'Publishing'],
    tabs: ['board', 'calendar', 'files'],
  },
};

/** Every project has these: what's happening, the people and the chat. */
export const ALWAYS = ['overview', 'team', 'messages'];

/** Each tab in plain words, as the client's app names it. */
export const TAB_WORDS: Record<string, string> = {
  overview: 'Home', board: 'Board', sprints: 'Sprints', calendar: 'Calendar', files: 'Reviews & files', content: 'Content calendar', team: 'Team', messages: 'Chat',
};

export function projectTabs(p: { kinds?: string[] | null; prelaunch?: boolean | null }): Set<string> | null {
  const kinds = (p.kinds ?? []).filter((k): k is Kind => k in KINDS);
  if (!kinds.length) return null;
  const tabs = new Set(ALWAYS);
  for (const k of kinds) KINDS[k].tabs.forEach((t) => tabs.add(t));
  if (p.prelaunch) tabs.add('content');
  return tabs;
}

/** The plain-words service line, from what's ticked, e.g. "Mobile app + pre-launch marketing". */
export function serviceLine(kinds: Kind[], services: string[], prelaunch: boolean) {
  const parts = services.length ? services : kinds.map((k) => KINDS[k].label);
  return [parts.join(' + '), prelaunch && !kinds.includes('marketing') ? 'pre-launch marketing' : ''].filter(Boolean).join(' + ');
}

/**
 * Where a task opens: its project's Board, or the Calendar on projects that have no Board
 * (departments ticked, none of them Build or Books). Matches public.project_task_link.
 */
export function taskLink(projectId: number, taskId: number, kinds?: string[] | null) {
  const k = kinds ?? [];
  const board = !k.length || k.includes('build') || k.includes('books');
  return `/projects/${projectId}/${board ? 'board' : 'calendar'}?task=${taskId}`;
}
