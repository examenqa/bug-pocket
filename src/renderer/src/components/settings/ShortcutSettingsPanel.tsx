import { useToast } from '../shared/ToastContext';
import React, { useEffect, useState } from 'react';
import { AlertTriangle, Keyboard, RefreshCw } from 'lucide-react';
import { friendlyError, messages } from '../../../../shared/userErrors';
import { conflictsWithShortcut, shortcutDefaults } from '../../../../shared/shortcuts';
import type { ShortcutAction, ShortcutSetting } from '../../../../shared/types';
import { shortcutDisplay } from '../../utils/display';
import { eventToAccelerator, isModifierOnlyKey } from '../../utils/shortcuts';
import { ConfirmButton } from '../shared/ConfirmAction';

export function ShortcutSettingsPanel({
  shortcuts,
  refresh
}: {
  shortcuts: ShortcutSetting[];
  refresh: () => Promise<void>;
}) {
  const showToast = useToast();
  const [recordingAction, setRecordingAction] = useState<ShortcutAction | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const modified = shortcuts.some(item =>
    item.accelerator !== shortcutDefaults[item.action].accelerator || !item.is_enabled);

  const updateShortcut = async (action: ShortcutAction, accelerator: string, enabled: boolean): Promise<void> => {
    setError('');
    if (conflictsWithShortcut(shortcuts, { action, accelerator, is_enabled: Number(enabled) })) {
      setError(messages.SHORTCUT_DUPLICATE);
      return;
    }
    setSaving(true);
    try {
      await window.bugPocket.updateShortcut(action, accelerator, enabled);
      await refresh();
      showToast('Shortcut updated');
    } catch (caught) {
      setError(friendlyError(caught));
    } finally {
      setSaving(false);
    }
  };

  const resetShortcuts = async (): Promise<void> => {
    setError('');
    await window.bugPocket.resetShortcuts();
    await refresh();
  };

  useEffect(() => {
    if (!recordingAction) return;
    let active = true;
    const cancel = () => { setRecordingAction(null); setError(''); };
    void window.bugPocket.suspendShortcuts().catch(caught => {
      if (active) { setRecordingAction(null); setError(friendlyError(caught)); }
    });
    const handleKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || isModifierOnlyKey(event.key)) return;
      if (event.key === 'Escape') return cancel();
      const accelerator = eventToAccelerator(event);
      if (!accelerator) {
        setError('Press a modifier key together with a letter, number or function key.');
        return;
      }
      setRecordingAction(null);
      void updateShortcut(recordingAction, accelerator, true);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('blur', cancel);
    return () => {
      active = false;
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('blur', cancel);
      void window.bugPocket.resumeShortcuts().catch(caught => setError(friendlyError(caught)));
    };
  }, [recordingAction]);

  return (
    <div className="panel shortcuts-panel">
      <div className="shortcut-helper-row">
        <h2><Keyboard size={16} /> Shortcuts</h2>
        <ConfirmButton className="shortcut-reset-button" disabled={!modified || !!recordingAction || saving}
          question="Reset all shortcuts?" details="This replaces your custom shortcuts with the defaults."
          confirmLabel="Reset shortcuts" success="Shortcuts reset" onConfirm={resetShortcuts}>
          <RefreshCw size={14} />
          Reset shortcuts
        </ConfirmButton>
      </div>
      <div className="shortcut-list">
        {shortcuts.map(shortcut => {
          const { action, accelerator, is_enabled } = shortcut;
          const { label, change } = shortcutDefaults[action];
          const recording = recordingAction === action;
          return (
            <div className="shortcut-row" key={action}>
              <div className="shortcut-copy">
                <strong>{label}</strong>
                {shortcut.registration_error && (
                  <em className="shortcut-warning"><AlertTriangle size={14} /> {shortcut.registration_error}</em>
                )}
              </div>
              <kbd aria-live="polite" className={recording ? 'shortcut-kbd recording' : is_enabled ? 'shortcut-kbd' : 'shortcut-kbd disabled'}>
                {recording ? 'Press new shortcut… (Esc to cancel)' : shortcutDisplay(shortcut)}
              </kbd>
              <button type="button" aria-label={recording ? 'Cancel shortcut change' : change}
                disabled={saving || (!!recordingAction && !recording)}
                onClick={() => { setError(''); setRecordingAction(recording ? null : action); }}>
                {recording ? 'Cancel' : 'Change'}
              </button>
              <label className="shortcut-toggle">
                <input type="checkbox" aria-label={label + ' shortcut enabled'} checked={!!is_enabled}
                  disabled={saving || !!recordingAction}
                  onChange={event => void updateShortcut(action, accelerator, event.target.checked)} />
                Enabled
              </label>
            </div>
          );
        })}
      </div>
      {error && <p className="settings-error" role="alert">{error}</p>}
    </div>
  );
}
