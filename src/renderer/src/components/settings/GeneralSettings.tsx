import React from 'react';
import type { SettingsData } from '../../../../shared/types';
import { settingsTitles } from '../../../../shared/navigation';
import { CapturePreferencesPanel } from './CapturePreferencesPanel';
import { ShortcutSettingsPanel } from './ShortcutSettingsPanel';

export function GeneralSettings({ settings, refresh }: { settings: SettingsData; refresh: () => Promise<void> }) {
  return (
    <section className="settings-section-group" aria-labelledby="settings-system-heading">
      <div className="settings-section-heading">
        <h2 id="settings-system-heading">{settingsTitles.general}</h2>
        <p>Choose keyboard shortcuts and how Quick Capture handles screenshots.</p>
      </div>
      <ShortcutSettingsPanel shortcuts={settings.shortcuts} refresh={refresh} />
      <CapturePreferencesPanel screenshotReviewEnabled={settings.quickCaptureAnnotateScreenshots}
        runOnSystemStartup={settings.runOnSystemStartup} startupStatus={settings.startupStatus} refresh={refresh} />
    </section>
  );
}
