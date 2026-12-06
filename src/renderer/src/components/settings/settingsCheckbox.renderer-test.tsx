import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { SettingsData } from '../../../../shared/types';
import { NativeOllamaSettings } from './AiSettings';
import { CapturePreferencesPanel } from './CapturePreferencesPanel';
import { OptionManager } from './OptionManager';
import { ShortcutSettingsPanel } from './ShortcutSettingsPanel';
import { SyncSettings } from './SyncSettings';
import '../../styles.css';

export async function verifySettingsCheckboxes(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const previousBridge = window.bugPocket;
  const noop = async () => {};
  const settings = { currentWorkspaceCanWrite: true, aiTriageEnabled: false, ollamaModelName: 'test-model' } as SettingsData;
  window.bugPocket = {
    ...previousBridge, getSettings: async () => settings, onSettingsChanged: () => () => {},
    getSyncSessionStatus: async () => ({ authenticated: false })
  } as typeof previousBridge;

  function inspect(selector: string, count: number, screen: string) {
    const controls = [...host.querySelectorAll<HTMLInputElement>(selector)];
    if (controls.length !== count) throw new Error(`${screen} expected ${count} checkboxes, found ${controls.length}`);
    for (const control of controls) {
      const style = getComputedStyle(control);
      const rect = control.getBoundingClientRect();
      const row = control.parentElement!.getBoundingClientRect();
      const borders = ['top', 'right', 'bottom', 'left'].map(side => {
        const prop = (name: string) => style.getPropertyValue(`border-${side}-${name}`);
        return { width: parseFloat(prop('width')), style: prop('style'), color: prop('color') };
      });
      // Chromium can round a 1 CSS px border down to one physical pixel at fractional Windows scales.
      if (Math.abs(rect.width - 16) > 0.02 || Math.abs(rect.height - 16) > 0.02 ||
          rect.left < row.left || rect.top < row.top ||
          rect.right > row.right || rect.bottom > row.bottom ||
          borders.some(border => border.width * window.devicePixelRatio < 0.99 || ['none', 'hidden'].includes(border.style) ||
            border.color === 'transparent' || border.color === 'rgba(0, 0, 0, 0)')) {
        throw new Error(`${screen}: ${rect.width}×${rect.height} checkbox, bounds ${JSON.stringify(rect)}, parent ${JSON.stringify(row)}, borders ${JSON.stringify(borders)}`);
      }
    }
    return controls;
  }

  try {
    await act(async () => root.render(<CapturePreferencesPanel screenshotReviewEnabled={false} runOnSystemStartup
      startupStatus={{ mode: 'store', state: 'enabledByPolicy', enabled: true, canDisable: false, message: 'Policy enabled' }}
      refresh={noop} />));
    const [review] = inspect('#quick-capture-review', 1, 'Capture Preferences');
    const [startup] = inspect('#run-on-startup', 1, 'Startup');
    if (review.checked || !startup.checked || !startup.disabled) throw new Error('Expected an unchecked preference and a checked, disabled startup control');
    const reviewStyle = getComputedStyle(review);
    const tickStyle = getComputedStyle(startup, '::before');
    if (reviewStyle.borderTopColor === reviewStyle.backgroundColor ||
        tickStyle.content === 'none' || tickStyle.borderRightStyle !== 'solid' ||
        tickStyle.color === getComputedStyle(startup).backgroundColor) {
      throw new Error('Unchecked border or checked, disabled tick lacks a visible paint');
    }
    review.focus();
    const focus = getComputedStyle(review);
    if (focus.outlineStyle === 'none' || parseFloat(focus.outlineWidth) < 1) throw new Error('Checkbox keyboard focus outline is missing');

    await act(async () => root.render(<ShortcutSettingsPanel shortcuts={[{
      id: 1, action: 'quick_capture', label: 'Quick Capture', accelerator: 'CommandOrControl+Alt+P', is_enabled: 1, sort_order: 0, updated_at: ''
    }]} refresh={noop} />));
    inspect('.shortcut-toggle input', 1, 'Workspace & Hotkeys');

    await act(async () => root.render(<OptionManager title="Applications" open onToggle={noop} mutationReady
      items={[{ id: 1, label: 'Example' }]} onAdd={noop} onDelete={noop} onUpdate={noop} onToggleSync={noop} />));
    inspect('.option-sync-toggle input', 1, 'Application sync');

    await act(async () => root.render(<NativeOllamaSettings mutationReady refresh={noop} />));
    inspect('input[type="checkbox"]', 1, 'Native Ollama');

    await act(async () => root.render(<SyncSettings settings={settings} mutationReady refresh={noop} showToast={noop} />));
    const openAdmin = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]');
    if (!openAdmin) throw new Error('Missing admin setup button');
    await act(async () => openAdmin.click());
    const team = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].find(button => button.textContent === 'Team');
    if (!team) throw new Error('Missing team workspace option');
    await act(async () => team.click());
    inspect('.sync-role-permission-toggle input', 4, 'Team role permissions');
  } finally {
    await act(async () => root.unmount());
    window.bugPocket = previousBridge;
    host.remove();
  }
}
