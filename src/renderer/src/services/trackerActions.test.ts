import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIssueDeepLink, generateReport, openTrackerIssue } from './reports';
import { defaultReportTemplates } from '../../../shared/reportTemplates';
import type { Attachment, BugDetails, ReportTemplate } from '../../../shared/types';

const bug = {
  id: 7, title: 'Report', note: 'Notes', issue_url: '', environment: 'Production', steps_to_reproduce: '', attachments: []
} as unknown as BugDetails;
const screenshot = { id: 11, source_type: 'snip' } as Attachment;
const options = { jiraWorkspaceUrl: 'https://team.atlassian.net', workspaceId: null, showToast: () => {} };
const template = { template_text: '{{title}}: {{note}}' } as ReportTemplate;

test('saved long-form variables still render like the canonical template names', () => {
  const report = { ...bug, steps_to_reproduce: 'Click Save', expected_result: 'Saved', actual_result: 'Stuck' };
  const render = (template_text: string) => generateReport(report, { ...template, template_text });
  const legacy = render('{{bugNote}} / {{stepsToReproduce}} / {{expectedResult}} / {{actualResult}}');
  assert.equal(legacy, 'Notes / 1. Click Save / Saved / Stuck');
  assert.equal(legacy, render('{{note}} / {{steps}} / {{expected}} / {{actual}}'));
  assert.equal(render('{{bugNote}} + {{note}} + {{unknown}}'), 'Notes + Notes + {{unknown}}');
});

test('built-in Markdown includes numbered steps, results and one environment block with literal user text', () => {
  const report = {
    ...bug, note: 'A & B / C', steps_to_reproduce: '1) Start\r\n\r\n- Press $1',
    expected_result: '  Works  ', actual_result: 'Stops', browser: 'Edge', severity: 'High'
  };
  for (const [name, templateText] of Object.entries(defaultReportTemplates)) {
    const markdown = generateReport(report, { name, template_text: templateText } as ReportTemplate);
    assert.match(markdown, /^# .*Report\n/);
    assert.ok(markdown.includes('## Steps to reproduce\n\n1. Start\n2. Press $1'));
    assert.ok(markdown.includes('## Expected result\n\nWorks\n\n## Actual result\n\nStops'));
    assert.ok(markdown.includes('## Environment\n\n- Environment: Production\n- Browser: Edge'));
    assert.ok(markdown.includes('A & B / C'));
    assert.doesNotMatch(markdown, /\n{3,}|\r|\{\{|\\n/);
    const link = buildIssueDeepLink('Linear', report, markdown);
    assert.equal(new URL(link!).searchParams.get('description'), markdown);
  }
  assert.match(generateReport({ ...report, steps_to_reproduce: 'Click Save' }), /1\. Click Save/);
});
for (const platform of ['Jira', 'Linear'] as const) {
  for (const hasApiKey of [true, false]) {
    test(`${platform} export uses local formatting with AI key present=${hasApiKey}`, async () => {
      let aiCalls = 0;
      const opened: string[] = [];
      const bridge = {
        copyReportImage: async () => {},
        getAiConfig: async () => { aiCalls++; return { hasApiKey }; },
        processIssueWithByokAi: async () => { aiCalls++; },
        openExternalUrl: async (url: string) => { opened.push(url); }
      };
      await openTrackerIssue(platform, bug, template, options, bridge);
      assert.equal(aiCalls, 0);
      assert.equal(opened.length, 1);
      assert.equal(new URL(opened[0]).searchParams.get('description'), 'Report: Notes');
    });
  }
}

test('invalid Jira configuration fails before opening the tracker, copying, or calling AI', async () => {
  let calls = 0;
  const countCall = async () => { calls++; };
  const bridge = { copyReportImage: countCall, openExternalUrl: countCall, getAiConfig: countCall };
  const report = { ...bug, attachments: [screenshot] };
  for (const jiraWorkspaceUrl of ['', 'not-a-url']) {
    await assert.rejects(
      openTrackerIssue('Jira', report, template, { ...options, jiraWorkspaceUrl }, bridge), /Configure your Jira/
    );
  }
  assert.equal(calls, 0);
});

for (const [severity, priority] of [
  ['Critical', 'Urgent'], ['High', 'High'], ['Medium', 'Medium'], ['Low', 'Low'],
  ['Custom', null], ['', null]
] as const) {
  test(`tracker URLs for severity "${severity}"`, () => {
    const report = { ...bug, severity };
    for (const platform of ['Linear', 'Jira'] as const) {
      const template = defaultReportTemplates[`${platform} Format`];
      const body = generateReport(report, { template_text: template } as ReportTemplate);
      const params = new URL(buildIssueDeepLink(platform, report, body, options)!).searchParams;
      assert.equal(params.get('priority'), platform === 'Linear' ? priority : null);
      assert.equal(params.get('description'), body);
      assert.ok(body.includes('## Details\n\n- Severity: ' + severity));
      assert.equal(params.has('labels'), false);
      assert.equal(params.has('team'), false);
    }
  });
}

for (const platform of ['Linear', 'Jira'] as const) {
  for (const hasScreenshot of [true, false]) {
    test(`${platform} hand-off with screenshot=${hasScreenshot}`, async () => {
      const events: unknown[] = [];
      const bridge = {
        copyReportImage: async (id: number, workspaceId: string | null) => { events.push(['copy', id, workspaceId]); },
        openExternalUrl: async (url: string) => { events.push(['open', new URL(url).hostname]); }
      };
      await openTrackerIssue(platform, { ...bug, attachments: hasScreenshot ? [screenshot] : [] }, template, {
        ...options, workspaceId: 'report-workspace', showToast: message => { events.push(['toast', message]); }
      }, bridge);
      const expected: unknown[] = [];
      if (hasScreenshot) {
        expected.push(['copy', bug.id, 'report-workspace']);
        expected.push(['toast', 'Screenshot copied. Press Ctrl+V in the issue description to add it.']);
      }
      expected.push(['open', platform === 'Linear' ? 'linear.new' : 'team.atlassian.net']);
      assert.deepEqual(events, expected);
    });
  }
}

test('clipboard failure leaves the tracker available and never reports a successful copy', async () => {
  const events: unknown[] = [];
  await openTrackerIssue('Linear', { ...bug, attachments: [screenshot] }, template, {
    ...options, showToast: (message, variant) => { events.push([message, variant]); }
  }, {
    copyReportImage: async () => { throw new Error('Clipboard unavailable'); },
    openExternalUrl: async () => { events.push('opened'); }
  });
  assert.deepEqual(events, [['Unable to copy the screenshot.', 'error'], 'opened']);
});

test('the pre-AI snapshot stays out of copied text and Jira and Linear prefills', () => {
  const report = { ...bug, ai_original: {
    captured_at: '2026-12-12T11:00:00.000Z', ai_triaged: 0, title: 'Private draft', note: 'Private note',
    steps_to_reproduce: 'Private steps', actual_result: 'Private actual', expected_result: 'Private expected'
  } };
  const text = generateReport(report);
  assert.doesNotMatch(text, /Private/);
  for (const platform of ['Jira', 'Linear'] as const) {
    assert.doesNotMatch(buildIssueDeepLink(platform, report, text, options)!, /Private/);
  }
});
