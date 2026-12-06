import React, { useEffect, useState } from 'react';
import type { StartupStatus } from '../../../../shared/types';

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
  const [saving, setSaving] = useState(false);
  const [startupFeedback, setStartupFeedback] = useState('');
  useEffect(() => {
    setStartupFeedback('');
  }, [startupStatus?.mode, startupStatus?.state, startupStatus?.enabled]);

  const updatePreference = async (nextEnabled: boolean): Promise<void> => {
    setSaving(true);
    try {
      await window.bugPocket.updateQuickCaptureAnnotationReview(nextEnabled);
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const updateStartupPreference = async (nextEnabled: boolean): Promise<void> => {
    setSaving(true);
    setStartupFeedback('');
    try {
      const status = await window.bugPocket.toggleStartup(nextEnabled);
      setStartupFeedback(status.message);
      await refresh();
    } catch {
      setStartupFeedback('The startup change could not be confirmed. Refresh settings before trying again.');
    } finally {
      setSaving(false);
    }
  };

  const blockedByUser = startupStatus?.state === 'blocked' || startupStatus?.state === 'disabledByUser';
  const blockedByPolicy = startupStatus?.state === 'disabledByPolicy';
  const enabled = startupStatus?.enabled ?? runOnSystemStartup;
  return (
    <div className="settings-compact-toggle-list">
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
      <section className="panel" aria-labelledby="startup-title">
        <h2 id="startup-title">Startup</h2>
        {blockedByUser || blockedByPolicy ? (
          <p className="settings-helper" role="status">{blockedByPolicy
            ? 'Windows policy disables startup. Check Settings → Apps → Startup or contact your administrator.'
            : 'To enable Bug Pocket at sign-in, turn it on in Windows Settings → Apps → Startup.'}</p>
        ) : (
          <div className="settings-compact-toggle">
            <input id="run-on-startup" type="checkbox" checked={enabled}
              disabled={saving || !startupStatus || startupStatus.enabled === null ||
                (enabled ? startupStatus.canDisable === false : startupStatus.canEnable === false)}
              aria-describedby="startup-status" onChange={event => void updateStartupPreference(event.target.checked)} />
            <span>
              <label htmlFor="run-on-startup">Run on System Startup</label>
              <small id="startup-status" role="status">{startupFeedback || startupStatus?.message || 'Reading startup status…'}</small>
            </span>
          </div>
        )}
      </section>
    </div>
  );
}
