import React, { useEffect, useState } from 'react';
import { Camera, Filter, Gauge, Plus, Search, X } from 'lucide-react';
import type { Bug, BugFilters, BugStatusCounts, SettingsData } from '../../../shared/types';
import { Badge } from '../components/shared/Badge';
import { Select } from '../components/shared/Select';
import { formatDate } from '../services/reports';
import { getEntryDisplay, formatTableDate, severityClass, statusPillClass, shortcutDisplay } from '../utils/display';
import { getActiveFilterChips, getModulesForApplication } from '../utils/filters';
import { resolveTaxonomyId } from '../utils/taxonomyIds';

export function Dashboard({ settings, onSelect }: { settings: SettingsData; onSelect: (id: number) => void }) {
  const [bugs, setBugs] = useState<Bug[]>([]);
  const [filters, setFilters] = useState<BugFilters>({ reported: 'all' });
  const [statusCounts, setStatusCounts] = useState<BugStatusCounts>({ total: 0, draft: 0, reported: 0, discarded: 0 });
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const refresh = async (): Promise<void> => {
      const [nextBugs, nextStatusCounts] = await Promise.all([
        window.bugPocket.listBugs(filters) as Promise<Bug[]>,
        window.bugPocket.getBugStatusCounts()
      ]);
      setBugs(nextBugs);
      setStatusCounts(nextStatusCounts);
    };
    void refresh();
    return window.bugPocket.onBugsChanged(() => { void refresh(); });
  }, [filters]);

  const moduleFilterOptions = getModulesForApplication(settings, filters.applicationId === 'all' ? null : filters.applicationId ?? null);
  const activeFilterChips = getActiveFilterChips(filters, settings);
  const quickPanelShortcut = shortcutDisplay(settings.shortcuts.find((shortcut) => shortcut.action === 'quick_capture'), 'Ctrl+Alt+P');
  const globalScreenshotShortcut = shortcutDisplay(settings.shortcuts.find((shortcut) => shortcut.action === 'global_screenshot'), 'Ctrl+Alt+S');
  const clearFilters = (): void => setFilters({ reported: 'all', search: filters.search ?? '' });
  const developerReadOnly = !settings.currentWorkspaceCanWrite;

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p>Capture bugs without breaking your flow.</p>
        </div>
        <div className="dashboard-screenshot-actions">
          <div className="dashboard-action">
            <button className="primary dashboard-screenshot-button" disabled={developerReadOnly} title={developerReadOnly ? 'Read-only access' : 'Take screenshot'} aria-label="Take screenshot" onClick={() => void window.bugPocket.startScreenshotCapture()}>
              <Camera size={17} strokeWidth={2.6} /> Screenshot
            </button>
            <span className="dashboard-action-shortcut">{globalScreenshotShortcut}</span>
          </div>
          <div className="dashboard-action">
            <button className="primary dashboard-screenshot-button" disabled={developerReadOnly} title={developerReadOnly ? 'Read-only access' : 'Open Quick Capture'} aria-label="Open Quick Capture" onClick={() => void window.bugPocket.openQuickCapture()}>
              <Plus size={17} strokeWidth={3} /> Quick Capture
            </button>
            <span className="dashboard-action-shortcut">{quickPanelShortcut}</span>
          </div>
        </div>
      </header>
      <div className="dashboard-controls">
        <nav className="capture-state-filters" aria-label="Capture state filters">
          {[
            { label: 'Active', value: 'all', count: statusCounts.total, help: 'Active includes Drafts and Reported. Discarded captures appear separately.' },
            { label: 'Drafts', value: 'Draft', count: statusCounts.draft },
            { label: 'Reported', value: 'Reported', count: statusCounts.reported },
            { label: 'Discarded', value: 'Discarded', count: statusCounts.discarded }
          ].map((tab) => (
            <button
              className={(filters.status ?? 'all') === tab.value ? 'state-tab active' : 'state-tab'}
              key={tab.value}
              aria-label={`${tab.label}, ${tab.count} ${tab.count === 1 ? 'capture' : 'captures'}`}
              aria-pressed={(filters.status ?? 'all') === tab.value}
              title={tab.help}
              type="button"
              onClick={() => setFilters({ ...filters, status: tab.value })}
            >
              {tab.label}
              <span className="state-tab-count" aria-hidden="true">{tab.count}</span>
            </button>
          ))}
        </nav>
        <div className="filter-commandbar">
          <label className="search-field">
            <Search size={16} aria-hidden="true" />
            <input aria-label="Search captures" placeholder="Search note, title, or tags" value={filters.search ?? ''} onChange={(event) => setFilters({ ...filters, search: event.target.value })} />
          </label>
          <div className="filter-actions">
            <button className="filter-toggle" aria-expanded={filtersOpen} aria-controls="dashboard-filters" onClick={() => setFiltersOpen((open) => !open)}>
              <Filter size={16} /> Filters {activeFilterChips.length ? <span>{activeFilterChips.length}</span> : null}
            </button>
            {activeFilterChips.length > 0 && <button type="button" className="clear-filters" onClick={clearFilters}>Clear filters</button>}
          </div>
        </div>
        {activeFilterChips.length > 0 && (
          <div className="active-filter-row" aria-label="Active filters">
            {activeFilterChips.map((chip) => <span className="chip filter-chip" key={`${chip.label}-${chip.value}`}>{chip.label}: {chip.value}</span>)}
          </div>
        )}
        <div className={filtersOpen ? 'filter-panel-shell open' : 'filter-panel-shell'} aria-hidden={!filtersOpen}>
          <div className="filter-panel-frame">
            <div className="filter-panel" id="dashboard-filters">
              <Select disabled={!filtersOpen} label="Entry Type" value={filters.entryType ?? 'all'} onChange={(value) => setFilters({ ...filters, entryType: value, status: 'all' })}>
                <option value="all">All types</option>
                {settings.entryTypes.map((type) => <option key={type.id} value={type.value}>{type.value}</option>)}
              </Select>
              <Select
                disabled={!filtersOpen}
                label="Application"
                value={filters.applicationId ?? 'all'}
                onChange={(value) => {
                  const applicationId = value === 'all' ? 'all' : resolveTaxonomyId(value, settings.applications) ?? 'all';
                  const nextModules = getModulesForApplication(settings, applicationId === 'all' ? null : applicationId);
                  const currentModuleStillVisible = nextModules.some((module) => module.id === filters.moduleId);
                  setFilters({ ...filters, applicationId, moduleId: currentModuleStillVisible ? filters.moduleId : 'all' });
                }}
              >
                <option value="all">All apps</option>
                {settings.applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}
              </Select>
              <Select disabled={!filtersOpen} label="Module" value={filters.moduleId ?? 'all'} onChange={(value) => setFilters({ ...filters, moduleId: value === 'all' ? 'all' : resolveTaxonomyId(value, moduleFilterOptions) ?? 'all' })}>
                <option value="all">All modules</option>
                {moduleFilterOptions.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}
              </Select>
              <Select disabled={!filtersOpen} label="Environment" value={filters.environmentId ?? 'all'} onChange={(value) => setFilters({ ...filters, environmentId: value === 'all' ? 'all' : resolveTaxonomyId(value, settings.environments) ?? 'all' })}>
                <option value="all">All envs</option>
                {settings.environments.map((environment) => <option key={environment.id} value={environment.id}>{environment.value}</option>)}
              </Select>
              <Select disabled={!filtersOpen} label="Severity" value={filters.severity ?? 'all'} onChange={(value) => setFilters({ ...filters, severity: value })}>
                <option value="all">All severities</option>
                {settings.severities.map((severity) => <option key={severity.id} value={severity.value}>{severity.value}</option>)}
              </Select>
            </div>
          </div>
        </div>
      </div>
      <div className="table-wrap">
        <table className="dashboard-table">
          <thead>
            <tr>
              <th>Entry</th>
              <th>Context</th>
              <th>State</th>
              <th>Created</th>
              <th>Attachments</th>
            </tr>
          </thead>
          <tbody>
            {bugs.map((bug) => {
              const entryDisplay = getEntryDisplay(bug);
              const issueKey = bug.issue_key || `BUG-${bug.id}`;
              const reportButtonId = `open-report-${bug.id}`;
              return (
                <tr key={bug.id} className="entry-row">
                  <td className="entry-cell">
                    <span className="issue-key">{issueKey}</span>
                    <div className="entry-heading">
                      <button
                        id={reportButtonId}
                        type="button"
                        className="entry-title"
                        aria-label={`Open report ${issueKey}: ${entryDisplay.title}. Severity ${bug.severity}`}
                        onFocus={event => {
                          if (event.currentTarget.matches(':focus-visible')) {
                            event.currentTarget.closest('tr')?.scrollIntoView({ block: 'nearest' });
                          }
                        }}
                        onClick={() => onSelect(bug.id)}
                      >
                        {entryDisplay.title}
                      </button>
                      <Badge>{bug.entry_type || 'Bug'}</Badge>
                    </div>
                    {entryDisplay.preview && <label className="table-note" htmlFor={reportButtonId}>{entryDisplay.preview}</label>}
                  </td>
                  <td className="context-cell">
                    <strong>{bug.application_name || '-'}</strong>
                    <span>{bug.module_name || '-'}</span>
                    <span>{bug.environment || 'No environment'}</span>
                  </td>
                  <td>
                    <div className="state-stack">
                      <span className={`state-pill ${statusPillClass(bug.status)}`}>{bug.status}</span>
                      <label
                        htmlFor={reportButtonId}
                        className={`state-icon-pill severity-pill severity-${severityClass(bug.severity)}`}
                        data-tooltip={`Severity: ${bug.severity}`}
                        aria-hidden="true"
                      >
                        <Gauge size={14} />
                      </label>
                    </div>
                  </td>
                  <td>
                    <label className="table-tooltip" htmlFor={reportButtonId} data-tooltip={`Created: ${formatDate(bug.created_at)}`}>
                      <time dateTime={bug.created_at}>{formatTableDate(bug.created_at)}</time>
                    </label>
                  </td>
                  <td className="attachment-cell">
                    {bug.attachment_count ? (
                      <span className="attachment-count">
                        <Camera size={15} aria-hidden="true" /> {bug.attachment_count}
                      </span>
                    ) : (
                      <span className="muted">-</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {!bugs.length && (
              <tr><td colSpan={5} className="empty"><Filter size={18} /> No entries match this view.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
