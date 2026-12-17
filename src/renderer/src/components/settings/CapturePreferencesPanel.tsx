import { useToast } from '../shared/ToastContext';
import React, { useEffect, useState } from 'react';
import { desktopStartup } from '../../../../shared/startup';
import { friendlyError, safeNotice } from '../../../../shared/userErrors';
import type { StartupStatus } from '../../../../shared/types';

const windowsGuidance = "Windows hasn't confirmed this. Check Settings > Apps > Startup.";

export function CapturePreferencesPanel({
  screenshotReviewEnabled,
  runOnSystemStartup,
  startupStatus,
  refresh
}: {
  screenshotReviewEnabled: boolean;
  runOnSystemStartup: boolean;
  startupStatus?: StartupStatus;
  refresh: () => Promise<void>;
}) {
  const showToast = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<StartupStatus>();
  useEffect(() => setResult(undefined), [startupStatus]);

  const updatePreference = async (nextEnabled: boolean): Promise<void> => {
    setSaving(true);
    setError('');
    try {
      await window.bugPocket.updateQuickCaptureAnnotationReview(nextEnabled);
      await refresh();
      showToast('Capture preference updated');
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setSaving(false);
    }
  };

  const updateStartupPreference = async (nextEnabled: boolean): Promise<void> => {
    setSaving(true);
    setError('');
    try {
      const startup = await window.bugPocket.toggleStartup(nextEnabled);
      setResult(startup);
      await refresh();
      if (startup.enabled === nextEnabled) showToast('Startup preference updated');
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setSaving(false);
    }
  };

  // Never infer Windows approval from the preference saved in the database.
  const status = result ?? startupStatus ?? desktopStartup;
  const blocked = ['blocked', 'disabledByUser', 'disabledByPolicy'].includes(status.state);
  const enabled = !blocked && status.enabled === true;
  const unavailable = status.enabled === null || status.state === 'unsupported';
  const disabled = saving || blocked || unavailable || status.state === 'enabledByPolicy' ||
    (enabled ? status.canDisable === false : status.canEnable === false);
  const unconfirmed = status.mode === 'store' && (blocked || unavailable ||
    (!enabled && (runOnSystemStartup || status.canEnable === false)));

  return (
    <div className="settings-compact-toggle-list">
      <section className="panel" aria-labelledby="startup-title">
        <h2 id="startup-title">Startup</h2>
        <div className="settings-compact-toggle">
          <input id="run-on-startup" type="checkbox" checked={enabled} disabled={disabled}
            aria-describedby="startup-status" onChange={event => void updateStartupPreference(event.target.checked)} />
          <span>
            <label htmlFor="run-on-startup">Start with Windows</label>
            <small id="startup-status" role="status">{unconfirmed ? windowsGuidance : safeNotice(status.message)}</small>
          </span>
        </div>
      </section>
      <section className="panel" aria-labelledby="capture-preferences-title">
        <h2 id="capture-preferences-title">Capture Preferences</h2>
        <div className="settings-compact-toggle">
          <input id="quick-capture-review" type="checkbox" checked={screenshotReviewEnabled} disabled={saving}
            aria-describedby="quick-capture-review-description" onChange={event => void updatePreference(event.target.checked)} />
          <span>
            <label htmlFor="quick-capture-review">Review screenshots before attaching in Quick Capture</label>
            <small id="quick-capture-review-description">Open snips in the annotation editor before attaching them.</small>
          </span>
        </div>
      </section>
      {error && <p role="alert" className="settings-error">{error}</p>}
    </div>
  );
}
