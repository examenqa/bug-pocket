import React, { lazy, Suspense, useEffect, useState } from 'react';
import type { SettingsData } from '../../../shared/types';
import { settingsTabForCard, type SettingsTab } from '../../../shared/navigation';
import { hasSettingsMutationBridge } from '../components/settings/settingsUtils';
import { useToast } from '../components/shared/ToastContext';
import { restorePendingKey, restoreSuccessKey, restoreSettingsSegmentKey } from '../utils/settingsKeys';

const GeneralSettings = lazy(() => import('../components/settings/GeneralSettings').then((module) => ({ default: module.GeneralSettings })));
const PresetSettings = lazy(() => import('../components/settings/PresetSettings').then((module) => ({ default: module.PresetSettings })));
const AiSettings = lazy(() => import('../components/settings/AiSettings').then((module) => ({ default: module.AiSettings })));
const TemplateSettings = lazy(() => import('../components/settings/TemplateSettings').then((module) => ({ default: module.TemplateSettings })));
const StorageSettings = lazy(() => import('../components/settings/StorageSettings').then((module) => ({ default: module.StorageSettings })));

const oldSegmentToTab: Record<string, SettingsTab> = {
  preferences: 'general',
  taxonomy: 'general',
  outbound: 'output',
  templates: 'output'
};

function tabFromRoute(route: string): SettingsTab {
  const path = route.split('?')[0];
  const segment = path.split('/')[2] ?? 'general';
  if (segment === 'presets' || segment === 'ai' || segment === 'output' || segment === 'storage' || segment === 'general') return segment;
  return oldSegmentToTab[segment] ?? 'general';
}

export function activeSettingsTab(route: string): SettingsTab {
  const card = new URLSearchParams(route.split('?')[1]).get('card');
  return settingsTabForCard(card) ?? tabFromRoute(route);
}

export function SettingsPage({
  settings,
  refresh,
  route
}: {
  settings: SettingsData;
  refresh: () => Promise<void>;
  route: string;
}) {
  const settingsMutationBridgeReady = hasSettingsMutationBridge();
  const [openSettingsCard, setOpenSettingsCard] = useState<string | null>(null);
  const showSettingsToast = useToast();
  const [restoreNotice, setRestoreNotice] = useState('');
  const requestedCard = new URLSearchParams(route.split('?')[1] ?? '').get('card');
  const cardTab = settingsTabForCard(requestedCard);
  const activeTab = activeSettingsTab(route);

  useEffect(() => {
    const savedSegment = window.sessionStorage.getItem(restoreSettingsSegmentKey);
    if (savedSegment && !route.startsWith('/settings/')) {
      const nextTab = tabFromRoute(`/settings/${savedSegment}`);
      window.location.hash = `/settings/${nextTab}`;
    }
    if (window.sessionStorage.getItem(restoreSuccessKey) === '1') {
      setRestoreNotice('Backup restored successfully. Bug Pocket reloaded your local database and attachments.');
      showSettingsToast('Backup restored successfully.');
    }
    window.sessionStorage.removeItem(restorePendingKey);
    window.sessionStorage.removeItem(restoreSuccessKey);
    window.sessionStorage.removeItem(restoreSettingsSegmentKey);
  }, []);

  useEffect(() => {
    setOpenSettingsCard(cardTab ? requestedCard : null);
  }, [cardTab, requestedCard]);

  const toggleSettingsCard = (cardId: string): void => { setOpenSettingsCard((current) => (current === cardId ? null : cardId)); };
  return (
    <section className="page settings-page">
      <header className="page-header">
        <div><h1>Settings</h1><p>Keep Bug Pocket focused, fast, and local-first.</p></div>
      </header>
      {!settingsMutationBridgeReady && (
        <div className="settings-warning">
          Restart Bug Pocket to finish loading settings edit and remove actions.
        </div>
      )}
      {restoreNotice && (
        <div className="settings-restore-success" role="status" aria-live="polite">
          <span>{restoreNotice}</span>
          <button type="button" aria-label="Dismiss restore message" onClick={() => setRestoreNotice('')}>Dismiss</button>
        </div>
      )}
      <div className="settings-full-panel">
        <Suspense fallback={<div className="panel">Loading settings...</div>}>
        {activeTab === 'general' && (
          <GeneralSettings
            settings={settings}
            mutationReady={settingsMutationBridgeReady}
            openSettingsCard={openSettingsCard}
            refresh={refresh}
            showToast={showSettingsToast}
            toggleSettingsCard={toggleSettingsCard}
          />
        )}
        {activeTab === 'presets' && (
          <PresetSettings
            settings={settings}
            mutationReady={settingsMutationBridgeReady}
            open={true}
            refresh={refresh}
            showToast={showSettingsToast}
            onToggle={() => setOpenSettingsCard('presets')}
          />
        )}
        {activeTab === 'ai' && (
          <AiSettings mutationReady={settingsMutationBridgeReady} refresh={refresh} />
        )}
        {activeTab === 'output' && (
          <TemplateSettings
            settings={settings}
            mutationReady={settingsMutationBridgeReady}
            openSettingsCard={openSettingsCard}
            refresh={refresh}
            toggleSettingsCard={toggleSettingsCard}
          />
        )}
        {activeTab === 'storage' && (
          <StorageSettings settings={settings} refresh={refresh} showToast={showSettingsToast} />
        )}
        </Suspense>
      </div>
    </section>
  );
}




