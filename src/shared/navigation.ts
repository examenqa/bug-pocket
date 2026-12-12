export const DASHBOARD_ROUTE = '/dashboard';

export type SettingsTab = 'general' | 'presets' | 'ai' | 'output' | 'storage';

// EXA-151: Only local settings destinations are available, including from saved links.
export function settingsTabForCard(card?: string | null): SettingsTab | null {
  if (!card) return null;
  if (card === 'presets') return 'presets';
  if (card === 'ai-options') return 'ai';
  if (['templates', 'issue-platforms', 'jira-workspace'].includes(card)) return 'output';
  if (['backup', 'data-management', 'storage'].includes(card)) return 'storage';
  if (['entry-types', 'applications', 'modules', 'environments', 'devices', 'browsers', 'user-roles', 'severity-values'].includes(card)) return 'general';
  return null;
}

export function settingsRouteForSection(section?: string): string {
  const tab = settingsTabForCard(section);
  return tab ? `/settings/${tab}?card=${section}` : '/settings/general';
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
