import React from 'react';
import { settingsTitles } from '../../../../shared/navigation';
import type { SettingsData } from '../../../../shared/types';
import { JiraWorkspacePanel } from './JiraWorkspacePanel';
import { OptionManager } from './OptionManager';
import { TemplateManager } from './TemplateManager';

export function TemplateSettings({
  settings,
  mutationReady,
  openSettingsCard,
  refresh,
  toggleSettingsCard
}: {
  settings: SettingsData;
  mutationReady: boolean;
  openSettingsCard: string | null;
  refresh: () => Promise<void>;
  toggleSettingsCard: (cardId: string) => void;
}) {
  return (
    <div className="settings-tab-stack">
      <section className="settings-section-group" aria-labelledby="settings-output-heading">
        <div className="settings-section-heading">
          <h2 id="settings-output-heading">{settingsTitles['reports-export']}</h2>
          <p>Choose where to send reports and how to format them.</p>
        </div>
        <div className="settings-grid outbound-grid">
          <OptionManager
            title="Report Destinations"
            noun="Report destination"
            open={openSettingsCard === 'issue-platforms'}
            onToggle={() => toggleSettingsCard('issue-platforms')}
            mutationReady={mutationReady}
            items={settings.issuePlatforms.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addConfigOption('issue_platform', value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateConfigOption(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteConfigOption(id); await refresh(); }}
          />
          <JiraWorkspacePanel value={settings.jiraWorkspaceUrl} mutationReady={mutationReady} refresh={refresh} />
        </div>
      </section>

      <section className="settings-section-group" aria-labelledby="settings-templates-heading">
        <TemplateManager templates={settings.reportTemplates} refresh={refresh} />
      </section>
    </div>
  );
}
