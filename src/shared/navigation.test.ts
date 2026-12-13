import assert from 'node:assert/strict';
import test from 'node:test';
import { activeSettingsTab, canonicalRoute, bugDetailsRoute, DASHBOARD_ROUTE, resolveMainShellRoute, settingsRouteForSection } from './navigation';

test('Ctrl+Alt+M navigation clears an open report by returning to the dashboard route', () => {
  const openReport = resolveMainShellRoute(bugDetailsRoute(42));
  assert.deepEqual(openReport, { view: 'bug', bugId: 42 });

  const afterMainPanelShortcut = resolveMainShellRoute(DASHBOARD_ROUTE);
  assert.deepEqual(afterMainPanelShortcut, { view: 'dashboard', bugId: null });
});

test('the dashboard list is rendered only for the exact dashboard route', () => {
  assert.equal(resolveMainShellRoute('/dashboard?bug=42').view, 'unknown');
  assert.equal(resolveMainShellRoute('/bugs/42').view, 'bug');
  assert.equal(resolveMainShellRoute('/dashboard').view, 'dashboard');
});

test('retired sections fall back to General without forwarding their card to the renderer', () => {
  for (const section of [undefined, 'workspace', 'sync', 'cloud-sync', 'teams', 'account']) {
    assert.equal(settingsRouteForSection(section), '/settings/general');
  }
  assert.equal(settingsRouteForSection('applications'), '/settings/presets-lists?card=applications');
  assert.equal(settingsRouteForSection('presets'), '/settings/presets-lists?card=presets');
  assert.equal(settingsRouteForSection('backup'), '/settings/storage?card=backup');
});

test('legacy Settings pages and card links redirect to one stable page and preserve the requested card', () => {
  for (const [old, current] of [
    ['preferences', 'general'], ['taxonomy', 'presets-lists'], ['presets', 'presets-lists'],
    ['general?card=modules', 'presets-lists?card=modules'],
    ['general?card=severity-values', 'presets-lists?card=severities'],
    ['taxonomy?card=entry-types', 'presets-lists?card=entry-types'],
    ['ai', 'ai'], ['outbound', 'reports-export'], ['output', 'reports-export'],
    ['templates', 'reports-export'], ['output?card=jira-workspace', 'reports-export?card=jira-workspace'],
    ['storage?card=backup', 'storage?card=backup'], ['sync?card=cloud-sync', 'general']
  ]) {
    const destination = '/settings/' + current;
    assert.equal(canonicalRoute('/settings/' + old), destination);
    assert.equal(canonicalRoute(destination), destination);
    assert.equal(activeSettingsTab(destination), current.split('?')[0]);
  }
  assert.equal(canonicalRoute('/settings?card=applications'), '/settings/presets-lists?card=applications');
  assert.equal(canonicalRoute('/bugs/42'), '/bugs/42');
  assert.equal(settingsRouteForSection('templates'), '/settings/reports-export?card=templates');
});
