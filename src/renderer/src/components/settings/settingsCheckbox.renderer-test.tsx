import { ToastProvider } from '../shared/ToastContext';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { defaultShortcuts } from '../../../../shared/shortcuts';
import { messages } from '../../../../shared/userErrors';
import type { SettingsData } from '../../../../shared/types';
import { NativeOllamaSettings } from './AiSettings';
import { CapturePreferencesPanel } from './CapturePreferencesPanel';
import { OptionManager } from './OptionManager';
import { ShortcutSettingsPanel } from './ShortcutSettingsPanel';
import '../../styles.css';

export async function verifySettingsCheckboxes(): Promise<void> {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const render = (child: React.ReactNode) => root.render(<ToastProvider>{child}</ToastProvider>);
  const previousBridge = window.bugPocket;
  const noop = async () => {};
  const settings = { currentWorkspaceCanWrite: true, aiTriageEnabled: false, ollamaModelName: 'test-model' } as SettingsData;
  window.bugPocket = {
    ...previousBridge, onToast: () => () => {}, getSettings: async () => settings, onSettingsChanged: () => () => {}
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
    await act(async () => render(<CapturePreferencesPanel screenshotReviewEnabled={false} runOnSystemStartup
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

    const items = defaultShortcuts.map((shortcut, id) => ({
      ...shortcut, id, updated_at: '', label: id === 0 ? 'Quick Capture Panel' : 'Main App Panel'
    }));
    let suspended = 0, resumed = 0;
    const calls: string[] = [];
    window.bugPocket.suspendShortcuts = async () => { suspended++; };
    window.bugPocket.resumeShortcuts = async () => { resumed++; };
    window.bugPocket.updateShortcut = async (_action, accelerator) => {
      calls.push(accelerator);
      if (accelerator === 'Alt+F8') throw new Error(messages.SHORTCUT_TAKEN);
      items[0].accelerator = accelerator;
    };
    const renderShortcuts = () => render(<ShortcutSettingsPanel shortcuts={items} refresh={async () => renderShortcuts()} />);
    await act(async () => renderShortcuts());
    inspect('.shortcut-toggle input', 3, 'General');
    const changes = [...host.querySelectorAll<HTMLButtonElement>('.shortcut-row button')];
    const names = ['Change Quick Capture shortcut', 'Change dashboard shortcut', 'Change screenshot shortcut'];
    if (!changes.every((button, i) => button.textContent === 'Change' && button.getAttribute('aria-label') === names[i]) ||
        /Quick Capture Panel|Main App Panel/.test(host.innerText)) throw new Error('Shortcut names must replace old database labels');
    const chip = () => host.querySelector('.shortcut-kbd')?.textContent;
    const change = async (key: string, ctrlKey = false) => {
      await act(async () => changes[0].click());
      if (chip() !== 'Press new shortcut… (Esc to cancel)') throw new Error('Expected shortcut prompt');
      await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, ctrlKey, bubbles: true })); });
    };
    await change('Escape');
    if (chip() !== 'Ctrl+Alt+P' || calls.length) throw new Error('Escape changed shortcut');
    await change('m', true);
    if (calls.length || chip() !== 'Ctrl+Alt+P' || !host.innerText.includes(messages.SHORTCUT_DUPLICATE)) throw new Error('Internal shortcut conflict');
    await change('F8');
    if (chip() !== 'Ctrl+Alt+P' || !host.innerText.includes(messages.SHORTCUT_TAKEN)) throw new Error('Windows shortcut conflict');
    await change('k');
    if (chip() !== 'Alt+K' || calls.join() !== 'Alt+F8,Alt+K' || suspended !== 4 || resumed !== 4 || !host.querySelector('.toast.success') || host.querySelector('.settings-error')) {
      throw new Error('The accepted shortcut should replace the old one and resume global shortcuts');
    }

    await act(async () => render(<OptionManager title="Applications" noun="Application" open onToggle={noop} mutationReady
      items={[{ id: 1, label: 'Example' }]} onAdd={async () => 2} onDelete={noop} onUpdate={noop} onToggleSync={noop} />));
    inspect('.option-sync-toggle input', 0, 'Application sync stays hidden even with a legacy callback');

    await act(async () => render(<NativeOllamaSettings mutationReady refresh={noop} />));
    inspect('input[type="checkbox"]', 1, 'Native Ollama');
  } finally {
    await act(async () => root.unmount());
    window.bugPocket = previousBridge;
    host.remove();
  }
}
