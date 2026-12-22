import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { SupportModal } from './SupportModal';
import { ToastProvider } from './ToastContext';
import type { FeedbackPayload } from '../../../../shared/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const passed: string[] = [];
const result = { passed, error: '' };

function check(value: unknown, message: string) {
  if (!value) throw new Error(message);
}

async function run() {
  const calls: FeedbackPayload[] = [];
  const copies: string[] = [];
  const emails: string[] = [];
  const links: string[] = [];
  const versions = { app_version: '1.1.2', windows_version: '10.0.26100' };
  let versionsAvailable = true;
  window.bugPocket = {
    onToast: () => () => {},
    getSupportVersions: async () => {
      if (!versionsAvailable) throw new Error('test only');
      return versions;
    },
    sendFeedback: async (payload: FeedbackPayload) => {
      calls.push(payload);
      if (calls.length === 1) return { success: false, code: 'rate_limited', delivery_status: 'not_sent' };
      if (calls.length === 2) return { success: false, code: 'network', delivery_status: 'not_sent' };
      if (calls.length === 3) throw new Error('untrusted diagnostic');
      return { success: true, delivery_status: 'accepted_by_recipient', report_id: 'BP-7K3M-Q9XD' };
    },
    copyText: async (text: string) => { copies.push(text); },
    openSupportEmail: async (text: string) => { emails.push(text); return { requested: true, copied: false }; },
    openExternalUrl: async (url: string) => { links.push(url); }
  } as unknown as Window['bugPocket'];

  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const show = (open: boolean) => root.render(
    <ToastProvider><SupportModal mode="bug" open={open} onClose={() => show(false)} /></ToastProvider>
  );
  const dialog = () => document.querySelector('dialog')!;
  const button = (name: string) => {
    const node = Array.from(dialog().querySelectorAll('button')).find(b => b.textContent === name);
    if (!node) throw new Error('Missing action ' + name);
    return node;
  };
  const click = (name: string) => act(async () => { button(name).click(); });
  const input = (node: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const message = () => dialog().querySelector<HTMLTextAreaElement>('textarea:not([readonly])')!;
  const email = () => dialog().querySelector<HTMLInputElement>('input[type=email]')!;
  const preview = () => dialog().querySelector<HTMLTextAreaElement>('textarea[readonly]')!.value;

  await act(async () => show(true));
  const category = dialog().querySelector('select')!;
  for (const [value, label, title] of [
    ['feature', 'Feature request', 'Request a feature'],
    ['ai_output', 'Inappropriate AI output', 'Report inappropriate AI output'],
    ['bug', 'Bug report', 'Report a bug']
  ]) {
    await act(async () => {
      category.value = value;
      category.dispatchEvent(new Event('change', { bubbles: true }));
    });
    check(category.selectedOptions[0].textContent === label && dialog().querySelector('h2')?.textContent === title
      && preview().startsWith('Category: ' + label + '\n'), 'category label, title and preview for ' + value);
  }
  check(button('Send').disabled, 'empty message must not send');
  check(dialog().textContent?.includes('This sends your message to Examen QA. See the privacy policy.'), 'consent');
  await act(async () => dialog().querySelector('a')!.click());
  check(links[0] === 'https://bugpocket.app/privacy#contacting-support', 'privacy destination');
  await input(message(), '  Reviewed text  ');
  await input(email(), 'report@example.invalid');
  const report = preview();
  check(report.includes(versions.app_version) && report.includes(versions.windows_version)
    && report.includes(email().value) && report.endsWith('Reviewed text'), 'normalized preview');
  check(!dialog().textContent?.includes('Email instead'), 'no fallback before a failure');
  await click('Cancel');
  await act(async () => show(true));
  check(calls.length === 0 && preview() === report, 'cancel preserves the draft without sending');
  passed.push('consent, trusted versions and no automatic dispatch');

  await click('Send');
  check(calls.length === 1 && calls[0].message === 'Reviewed text' && calls[0].user_email === email().value, 'one normalized dispatch');
  const alert = () => dialog().querySelector<HTMLElement>('.support-callout[role="alert"]')!;
  check(alert().textContent === "You've sent several reports recently. Try again in about 10 minutes, or email us instead."
    && preview() === report, 'rate limit keeps preview');
  await click('Send');
  check(alert().textContent === "Couldn't send. You seem to be offline. Check your connection and try again. Your message is kept."
    && alert().querySelector('svg') && getComputedStyle(alert()).fontWeight === '400'
    && !button('Send').disabled && preview() === report, 'offline callout keeps the report and allows retry');
  await click('Copy report');
  await click('Email instead');
  check(copies[0] === report && emails[0] === report, 'both fallback actions use the exact preview');
  await click('Send');
  check(calls.length === 3 && preview() === report && alert().textContent?.includes('duplicate')
    && !dialog().textContent?.includes('untrusted diagnostic'), 'uncertainty warns without retrying');
  passed.push('rejection, copy and email fallback, ambiguous delivery');

  await click('Send');
  const heading = dialog().querySelector('h2');
  check(calls.length === 4 && !message() && !email() && heading?.textContent === 'Report sent'
    && document.activeElement === heading, 'receipt replaces form and focuses heading');
  check(dialog().textContent?.includes("Thanks. We'll reply to report@example.invalid.")
    && dialog().textContent?.includes('Quote this if you email us.'), 'success message and reference guidance');
  const reference = dialog().querySelector('.support-reference span')!;
  check(reference.textContent === 'Reference: BP-7K3M-Q9XD' && getComputedStyle(reference).userSelect === 'text', 'selectable reference');
  await click('Copy');
  check(copies[1] === 'BP-7K3M-Q9XD' && calls.length === 4, 'copy just the reference without resending');
  await click('Send another');
  check(!message().value && email().value === 'report@example.invalid' && button('Send').disabled
    && document.activeElement === message() && !dialog().querySelector('.support-reference'), 'reset with reply address');
  await act(async () => {
    const select = dialog().querySelector('select')!;
    select.value = 'feature';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await input(email(), '');
  await input(message(), 'Another idea');
  await click('Send');
  check(!message() && dialog().textContent?.includes('Thanks for your feedback.'), 'anonymous receipt');
  await click('Send another');
  check(dialog().querySelector('select')?.value === 'feature' && !message().value, 'retain selected category');
  await input(message(), 'Last idea');
  await click('Send');
  await click('Close');
  versionsAvailable = false;
  await act(async () => show(true));
  check(!email().value && !message().value && dialog().querySelector('select')?.value === 'bug', 'fresh menu entry');
  await input(message(), 'Unsent draft');
  check(button('Send').disabled && !button('Copy report').disabled, 'no dispatch without a version preview');
  await act(async () => root.unmount());
  passed.push('confirmed receipt, draft clearing, unavailable versions');
}

void run().catch(error => { result.error = error.stack || String(error); })
  .finally(() => { Object.assign(window, { supportModalResult: result }); });
