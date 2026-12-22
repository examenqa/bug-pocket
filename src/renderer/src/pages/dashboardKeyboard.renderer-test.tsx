import React from 'react';
import { createRoot } from 'react-dom/client';
import type { SettingsData } from '../../../shared/types';
import { QuickSearchSelect } from '../components/QuickSearchSelect';
import { ToastProvider } from '../components/shared/ToastContext';
import { App } from '../App';
import { Dashboard } from './DashboardPage';
import '../styles.css';

type TestInput = 'Tab' | 'Enter' | 'Space' | { x: number; y: number; action?: 'hover' | 'drag' };

declare global {
  interface Window {
    dashboardKeyboardSteps: AsyncGenerator<TestInput>;
  }
}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function waitForElement(parent: Element, selector: string, expected?: Element): Promise<Element> {
  const deadline = performance.now() + 5000;
  do {
    const element = parent.querySelector(selector);
    if (element && (!expected || expected === element)) return element;
    await new Promise(resolve => setTimeout(resolve, 20));
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${selector}`);
}

function clickPosition(element: Element) {
  element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Each yield lets Chromium deliver native input before the next assertion.
async function* checkDashboard(): AsyncGenerator<TestInput> {
  const opened: number[] = [];
  const bug = {
    id: 3, issue_key: 'ARR-3', title: 'Checkout total', note: 'The cart shows the full price.',
    status: 'Draft', severity: 'High', created_at: '2026-11-20T12:00:00Z', attachment_count: 1
  };
  const other = {
    ...bug, id: 42, issue_key: '', status: 'Reported', severity: 'Medium', attachment_count: 0,
    title: 'Delivery preferences are lost when returning to the previous step in the checkout form'
  };
  const settings = {
    currentWorkspaceCanWrite: false, shortcuts: [], applications: [], modules: [],
    environments: [], entryTypes: [], severities: []
  } as unknown as SettingsData;
  window.bugPocket = {
    listBugs: async () => [bug, other, ...Array.from({ length: 24 }, (_, i) => ({ ...bug, id: 100 + i }))],
    getBugStatusCounts: async () => ({ total: 2, draft: 1, reported: 1, discarded: 3 }),
    onBugsChanged: () => () => {}
  } as unknown as typeof window.bugPocket;
  const container = document.body.appendChild(document.createElement('div'));
  container.className = 'content';
  const root = createRoot(container);
  try {
    root.render(<Dashboard settings={settings} onSelect={id => opened.push(id)} />);
    const row = await waitForElement(container, 'tbody tr');
    const search = container.querySelector<HTMLInputElement>('.search-field input');
    check(search?.ariaLabel === 'Search captures' && search.placeholder === 'Search note, title, or tags' &&
      !container.querySelector('.search-field')?.textContent?.trim(), 'Dashboard search needs an accessible name and a placeholder only');
    const icon = container.querySelector('.search-field svg')!;
    check(getComputedStyle(icon).cursor === 'default' && getComputedStyle(search).cursor === 'text', 'Search icon and typing cursors');
    yield clickPosition(icon);
    check(document.activeElement === search, 'Search icon must focus search');
    const tabs = [...container.querySelectorAll<HTMLButtonElement>('.state-tab')];
    check(tabs[0].ariaLabel === 'Active, 2 captures' && tabs[0].ariaPressed === 'true' &&
      tabs[0].title.includes('Drafts and Reported') && tabs[0].textContent?.startsWith('Active'),
      'Active must describe the two non-discarded reports');
    check(tabs[3].ariaLabel === 'Discarded, 3 captures', 'Discarded has its own count');
    yield clickPosition(tabs[3]);
    check(tabs[3].ariaPressed === 'true' && tabs[0].matches('[aria-pressed=false]'), 'Discarded can be selected independently');
    yield clickPosition(tabs[0]);
    check(tabs[0].ariaPressed === 'true', 'Active can be selected again');
    const nextRow = row.nextElementSibling;
    check(nextRow, 'Expected two dashboard entries');
    const open = row.querySelector('button');
    const next = nextRow.querySelector('button');
    check(open && next, 'Each row needs a native title button');
    for (const button of [open, next]) {
      const entry = button.closest('tr')!;
      const stops = [...entry.querySelectorAll<HTMLElement>('*')].filter(item => item.tabIndex >= 0);
      check(!entry.matches('[role=button], [tabindex]'), 'The table row must be passive');
      check(stops.length === 1 && stops[0] === button && button.type === 'button' && !button.disabled,
        'Only the report title should be tabbable, even with attachments');
    }
    check(row.querySelector('span.issue-key')?.textContent === 'ARR-3' && open.textContent === bug.title,
      'Show the ID alone in a plain chip and the title in the button');
    check(open.ariaLabel === 'Open report ARR-3: Checkout total. Severity High', 'Missing report name or severity');
    check(next.ariaLabel === `Open report BUG-42: ${other.title}. Severity Medium`, 'Preserve fallback ID and full title');
    check(next.scrollWidth > next.clientWidth && getComputedStyle(next).textOverflow === 'ellipsis',
      'Long titles should truncate visually');
    const severity = row.querySelector('.severity-pill');
    check(severity && severity.matches('[aria-hidden="true"]:not([tabindex])[data-tooltip="Severity: High"]'),
      'The severity gauge must be decorative with a hover tooltip');

    container.querySelector<HTMLButtonElement>('.filter-toggle')!.focus();
    yield 'Tab';
    check(document.activeElement === open && open.matches(':focus-visible'), 'Tab must reach the title');
    check(getComputedStyle(row).outlineStyle !== 'none', 'Keyboard focus must outline the row');
    yield 'Enter';
    check(opened.join() === '3', 'Enter must open the first report once');
    yield 'Tab';
    check(document.activeElement === next, 'Tab must move directly to the next report title');
    yield 'Space';
    check(opened.join() === '3,42', 'Space must open the second report once');

    yield { ...clickPosition(severity), action: 'hover' };
    check(severity.matches(':hover') && getComputedStyle(severity, '::after').content.includes('Severity: High'),
      'The stretched button must leave the severity tooltip visible on hover');
    for (const selector of ['.issue-key', '.entry-title', '.badge', '.table-note', '.context-cell strong',
      '.state-pill', '.severity-pill', 'time', '.attachment-count']) {
      const before = opened.length;
      yield clickPosition(row.querySelector(selector)!);
      check(opened.length === before + 1 && opened[before] === bug.id, `Clicking ${selector} must open the report once`);
    }
    const empty = nextRow.querySelector('.attachment-cell')!;
    const point = clickPosition(empty);
    check(document.elementFromPoint(point.x, point.y) === next, 'The title button must cover empty cell space');
    yield point;
    check(opened.at(-1) === other.id, 'The stretched button must open its own report');

    const note = row.querySelector('.table-note')!;
    for (const item of [note, row.querySelector('time')!]) {
      check(getComputedStyle(item).cursor === 'text' && getComputedStyle(item).userSelect === 'text', 'Selectable report text');
    }
    for (const item of [row, open, severity, tabs[0]]) {
      check(getComputedStyle(item).cursor === 'default', 'Arrow expected on ' + item.className);
    }
    const { y } = clickPosition(note);
    const before = opened.length;
    yield { action: 'drag', x: note.getBoundingClientRect().left + 1, y };
    check(window.getSelection()?.toString().startsWith('The cart') && opened.length === before,
      'Dragging should select description text without navigating');

    const header = container.querySelector('thead')!;
    const rows = container.querySelectorAll('tbody tr');
    for (const width of [1180, 960]) {
      container.style.width = (width - 228) + 'px';
      container.style.height = width === 960 ? '580px' : '720px';
      container.scrollTop = 0;
      const top = container.getBoundingClientRect().top;
      check(header.getBoundingClientRect().top > top, 'Header starts below Dashboard controls');
      container.scrollTop = rows[8].getBoundingClientRect().top - top + 8;
      check(Math.abs(header.getBoundingClientRect().top - top) < 1 &&
        search.getBoundingClientRect().bottom < top, 'Only column headings should stick');
      for (const [i, cell] of [...header.querySelectorAll('th')].entries()) {
        const a = cell.getBoundingClientRect();
        const b = rows[9].children[i].getBoundingClientRect();
        check(Math.abs(a.left - b.left) < 1 && Math.abs(a.width - b.width) < 1, 'Sticky columns must align');
      }
      const title = rows[8].querySelector<HTMLButtonElement>('button')!;
      rows[7].querySelector<HTMLButtonElement>('button')!.focus({ preventScroll: true });
      container.scrollTop += rows[8].getBoundingClientRect().top - top + 8;
      yield 'Tab';
      check(document.activeElement === title && rows[8].getBoundingClientRect().top >= header.getBoundingClientRect().bottom,
        'Keyboard focus must reveal the entire row below the sticky header');
    }
  } finally {
    root.unmount();
    container.remove();
  }
}

async function* checkComboCursors(): AsyncGenerator<TestInput> {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const labels = ['Application', 'Module', 'Environment', 'User Role'];
  window.bugPocket = { ...window.bugPocket, onToast: () => () => {} };
  try {
    root.render(<ToastProvider><div className="quick-window"><div className="quick-field-grid">
      {labels.map(label => <QuickSearchSelect key={label} label={label} value={1}
        options={[{ key: 'one', value: 1, label: 'Example' }]} onChange={() => {}} />)}
    </div></div></ToastProvider>);
    await waitForElement(host, '.quick-combo-toggle');
    const inputs = host.querySelectorAll('input');
    check(inputs.length === labels.length, 'Expected four searchable fields');
    for (const input of inputs) {
      const rect = input.getBoundingClientRect();
      const point = { x: rect.right - 15, y: rect.top + rect.height / 2 };
      yield { ...point, action: 'hover' };
      const toggle = document.elementFromPoint(point.x, point.y);
      check(toggle?.matches('.quick-combo-toggle') && getComputedStyle(toggle).cursor === 'default'
        && getComputedStyle(input).cursor === 'text', 'Chevron must be a separate arrow target');
      yield point;
      check(document.activeElement === input && input.matches('[aria-expanded=true]') &&
        document.querySelector('[role=listbox]'), 'Chevron opens the list and focuses typing');
      yield point;
      check(input.matches('[aria-expanded=false]') && !document.querySelector('[role=listbox]'), 'Chevron closes the list');
    }
  } finally {
    root.unmount();
    host.remove();
  }
}

async function* checkNavigation(): AsyncGenerator<TestInput> {
  yield* checkDashboard();
  yield* checkComboCursors();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const subscribe = () => () => {};
  window.bugPocket = {
    ...window.bugPocket, onNavigate: subscribe, onSettingsChanged: subscribe, onToast: subscribe,
    onDetailsFlushRequest: subscribe, onDetailsResume: subscribe, onShortcutsChanged: subscribe,
    hasFfmpegSource: async () => false, getAiConfig: async () => ({ configuredProviders: {} }),
    getSettings: async () => ({
      shortcuts: [], applications: [], modules: [], entryTypes: [], environments: [], presets: [],
      severities: [], devices: [], browsers: [], userRoles: [], issuePlatforms: [], reportTemplates: []
    })
  } as unknown as typeof window.bugPocket;
  try {
    root.render(<App />);
    const current = '.sidebar [aria-current="page"]';
    const dashboard = await waitForElement(host, current);
    const settings = host.querySelector('.settings-parent')!;
    yield 'Tab';
    check(document.activeElement === dashboard && getComputedStyle(dashboard).outlineStyle !== 'none',
      'Dashboard should have a visible keyboard ring');
    for (const label of ['Dashboard', 'General', 'Presets & Lists', 'AI Processing', 'Reports & Export', 'Storage & Backups']) {
      const item = [...host.querySelectorAll<HTMLButtonElement>('.sidebar button')].find(b => b.textContent?.trim() === label);
      check(item, 'Missing ' + label);
      yield clickPosition(item);
      await waitForElement(host, current, item);
      function verify() {
        check(item && item.matches(current) && host.querySelectorAll(current).length === 1, 'Wrong current page for ' + label);
        check(getComputedStyle(item).backgroundColor === 'rgb(225, 239, 255)' &&
          getComputedStyle(item, '::before').width === '4px', 'Highlight disappeared on ' + label);
      }
      verify();
      item.blur();
      verify();
      yield clickPosition(host.querySelector('main h1')!);
      verify();
      // A separate browsing context delivers a real window blur in headless Chromium.
      const frame = document.body.appendChild(document.createElement('iframe'));
      let blurred = false;
      window.addEventListener('blur', () => { blurred = true; }, { once: true });
      frame.contentWindow!.focus();
      check(blurred && document.activeElement === frame, 'Expected window to lose focus');
      verify();
      frame.remove();
      window.focus();
      if (item === dashboard) {
        yield clickPosition(settings);
        await waitForElement(host, '.settings-subnav-link');
      }
    }
    yield clickPosition(host.querySelector('.support-nav')!);
    check(host.querySelector(current)?.textContent?.trim() === 'Storage & Backups', 'Help opens a menu without changing pages');
  } finally {
    root.unmount();
    host.remove();
  }
}

window.dashboardKeyboardSteps = checkNavigation();
