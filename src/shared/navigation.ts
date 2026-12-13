export const DASHBOARD_ROUTE = '/dashboard';

export const settingsTitles = {
  general: 'General',
  'presets-lists': 'Presets & Lists',
  ai: 'AI Processing',
  'reports-export': 'Reports & Export',
  storage: 'Storage & Backups'
} as const;
export type SettingsTab = keyof typeof settingsTitles;

const oldPages: Record<string, SettingsTab> = {
  preferences: 'general', hotkeys: 'general', presets: 'presets-lists', taxonomy: 'presets-lists',
  lists: 'presets-lists', output: 'reports-export', outbound: 'reports-export', templates: 'reports-export'
};

function canonicalCard(card: string): string {
  return card === 'severity-values' ? 'severities' : card;
}

export function settingsTabForCard(card?: string | null): SettingsTab | null {
  if (!card) return null;
  if (['shortcuts', 'startup', 'capture-preferences'].includes(card)) return 'general';
  if (['presets', 'applications', 'modules', 'environments', 'devices', 'browsers', 'user-roles', 'entry-types', 'severities'].includes(canonicalCard(card))) return 'presets-lists';
  if (card === 'ai-options') return 'ai';
  if (['templates', 'issue-platforms', 'jira-workspace'].includes(card)) return 'reports-export';
  if (['backup', 'data-management', 'storage'].includes(card)) return 'storage';
  return null;
}

function settingsTab(segment: string): SettingsTab {
  if (Object.hasOwn(settingsTitles, segment)) return segment as SettingsTab;
  return Object.hasOwn(oldPages, segment) ? oldPages[segment] : 'general';
}

// Resolve saved links and native navigation in one place. A card can have moved
// to a different page. Retired destinations must never reopen a hidden section.
export function canonicalRoute(route: string): string {
  const [path, query] = route.split('?');
  if (path !== '/settings' && !path.startsWith('/settings/')) return route;
  const segment = path.split('/')[2] ?? '';
  const requested = new URLSearchParams(query).get('card');
  const isPage = Object.hasOwn(oldPages, segment) || Object.hasOwn(settingsTitles, segment);
  const card = canonicalCard(requested ?? (isPage ? '' : segment));
  const tab = settingsTabForCard(card);
  return tab ? `/settings/${tab}?card=${card}` : `/settings/${settingsTab(segment)}`;
}

export function activeSettingsTab(route: string): SettingsTab {
  return settingsTab(canonicalRoute(route).split('?')[0].split('/')[2]);
}

export function settingsRouteForSection(section = ''): string {
  return settingsTabForCard(section)
    ? canonicalRoute('/settings?card=' + section)
    : `/settings/${settingsTab(section)}`;
}

export function bugDetailsRoute(id: number): string {
  if (!Number.isInteger(id) || id <= 0) throw new Error('Bug ID must be a positive integer.');
  return `/bugs/${id}`;
}

export type MainShellRouteState =
  | { view: 'dashboard'; bugId: null }
  | { view: 'bug'; bugId: number }
  | { view: 'settings'; bugId: null }
  | { view: 'unknown'; bugId: null };

export function resolveMainShellRoute(route: string): MainShellRouteState {
  if (route === DASHBOARD_ROUTE) return { view: 'dashboard', bugId: null };
  const bugMatch = route.match(/^\/bugs\/(\d+)$/);
  if (bugMatch) return { view: 'bug', bugId: Number(bugMatch[1]) };
  if (route.startsWith('/settings')) return { view: 'settings', bugId: null };
  return { view: 'unknown', bugId: null };
}
