import React, { useState } from 'react';
import type { SettingsData } from '../../../../shared/types';
import { settingsTitles } from '../../../../shared/navigation';
import { ModuleManager } from './ModuleManager';
import { OptionManager } from './OptionManager';
import { PresetManager } from './PresetManager';

interface PresetSettingsProps {
  settings: SettingsData;
  mutationReady: boolean;
  openSettingsCard: string | null;
  refresh: () => Promise<void>;
  showToast: (message: string, variant?: 'success' | 'info' | 'error') => void;
  toggleSettingsCard: (cardId: string) => void;
}

export function PresetSettings({
  settings,
  mutationReady,
  openSettingsCard,
  refresh,
  showToast,
  toggleSettingsCard
}: PresetSettingsProps) {
  const taxonomyReadOnly = !settings.currentWorkspaceCanWrite;
  const taxonomyReadOnlyMessage = 'Lists are read-only.';

  const [presetsOpen, setPresetsOpen] = useState(true);

  return (
    <div className="settings-tab-stack">
      <section className="settings-section-group" aria-labelledby="settings-presets-heading">
        <div className="settings-section-heading">
          <h2 id="settings-presets-heading">{settingsTitles['presets-lists']}</h2>
          <p>Use presets to fill in frequently used fields in Quick Capture.</p>
        </div>
        <PresetManager settings={settings} mutationReady={mutationReady} refresh={refresh} showToast={showToast}
          open={presetsOpen} onToggle={() => setPresetsOpen(open => !open)} />
      </section>

      <section className="settings-section-group" aria-labelledby="settings-taxonomy-heading">
        <div className="settings-section-heading">
          <h2 id="settings-taxonomy-heading">Lists</h2>
          <p>Each new application starts with a General module.</p>
        </div>
        <div className="settings-grid taxonomy-grid">
          <OptionManager
            title="Applications"
            noun="Application"
            open={openSettingsCard === 'applications'}
            onToggle={() => toggleSettingsCard('applications')}
            mutationReady={mutationReady}
            items={settings.applications.map((item) => ({ id: item.id, label: item.name, issuePrefix: item.issue_prefix, contextDescription: item.context_description ?? '' }))}
            addPlaceholder="Application name"
            addButtonLabel="Add"
            addContextLabel="Application Description"
            addContextRequired={true}
            addCodeLabel="Issue Prefix"
            addCodeRequired={true}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            onAdd={async (value, contextDescription = '', issuePrefix = '') => { const created = await window.bugPocket.addApplication(value, contextDescription, issuePrefix); await refresh(); return created.id; }}
            onUpdate={async (id, value, item) => { await window.bugPocket.updateApplication(id, value, item.contextDescription ?? '', item.issuePrefix ?? ''); await refresh(); }}
            onUpdateContext={async (id, contextDescription) => { await window.bugPocket.updateApplicationContext(id, contextDescription); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteApplication(id); await refresh(); }}
          />
          <ModuleManager open={openSettingsCard === 'modules'} onToggle={() => toggleSettingsCard('modules')} applications={settings.applications} modules={settings.modules} mutationReady={mutationReady} refresh={refresh} showToast={showToast} readOnly={taxonomyReadOnly} readOnlyMessage={taxonomyReadOnlyMessage} />
          <OptionManager
            title="Environments"
            noun="Environment"
            open={openSettingsCard === 'environments'}
            onToggle={() => toggleSettingsCard('environments')}
            mutationReady={mutationReady}
            items={settings.environments.map((item) => ({ id: item.id, label: item.value }))}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            onAdd={async (value) => { const created = await window.bugPocket.addEnvironment(value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateEnvironment(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteEnvironment(id); await refresh(); }}
            onMerge={async (sourceId, targetId) => { await window.bugPocket.mergeReference('environment', sourceId, targetId); await refresh(); }}
          />
          <OptionManager
            title="Devices"
            noun="Device"
            open={openSettingsCard === 'devices'}
            onToggle={() => toggleSettingsCard('devices')}
            mutationReady={mutationReady}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            items={settings.devices.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addDevice(value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateDevice(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteDevice(id); await refresh(); }}
            onMerge={async (sourceId, targetId) => { await window.bugPocket.mergeReference('device', sourceId, targetId); await refresh(); }}
          />
          <OptionManager
            title="Browsers"
            noun="Browser"
            open={openSettingsCard === 'browsers'}
            onToggle={() => toggleSettingsCard('browsers')}
            mutationReady={mutationReady}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            items={settings.browsers.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addBrowser(value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateBrowser(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteBrowser(id); await refresh(); }}
            onMerge={async (sourceId, targetId) => { await window.bugPocket.mergeReference('browser', sourceId, targetId); await refresh(); }}
          />
          <OptionManager
            title="User roles"
            noun="User role"
            open={openSettingsCard === 'user-roles'}
            onToggle={() => toggleSettingsCard('user-roles')}
            mutationReady={mutationReady}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            items={settings.userRoles.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addUserRole(value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateUserRole(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteUserRole(id); await refresh(); }}
            onMerge={async (sourceId, targetId) => { await window.bugPocket.mergeReference('user_role', sourceId, targetId); await refresh(); }}
          />
          <OptionManager
            title="Entry types"
            noun="Entry type"
            open={openSettingsCard === 'entry-types'}
            onToggle={() => toggleSettingsCard('entry-types')}
            mutationReady={mutationReady}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            items={settings.entryTypes.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addConfigOption('entry_type', value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateConfigOption(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteConfigOption(id); await refresh(); }}
          />
          <OptionManager
            title="Severities"
            noun="Severity"
            open={openSettingsCard === 'severities'}
            onToggle={() => toggleSettingsCard('severities')}
            mutationReady={mutationReady}
            readOnly={taxonomyReadOnly}
            readOnlyMessage={taxonomyReadOnlyMessage}
            items={settings.severities.map((item) => ({ id: item.id, label: item.value }))}
            onAdd={async (value) => { const created = await window.bugPocket.addConfigOption('severity', value); await refresh(); return created.id; }}
            onUpdate={async (id, value) => { await window.bugPocket.updateConfigOption(id, value); await refresh(); }}
            onDelete={async (id) => { await window.bugPocket.deleteConfigOption(id); await refresh(); }}
          />
        </div>
      </section>
    </div>
  );
}
