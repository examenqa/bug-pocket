import assert from 'node:assert/strict';
import test from 'node:test';
import { buildIssueDeepLink, generateReport, openTrackerIssue } from './reports';
import { defaultReportTemplates } from '../../../shared/reportTemplates';
import type { BugDetails,ReportTemplate } from '../../../shared/types';
const bug={title:'Report',note:'Notes',issue_url:'',environment:'Production',steps_to_reproduce:'',attachments:[]} as unknown as BugDetails;
const template={template_text:'{{title}}: {{note}}'} as ReportTemplate;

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
for(const platform of ['Jira','Linear'] as const) for(const hasApiKey of [true,false]) {
  test(`${platform} export uses local formatting with AI key present=${hasApiKey}`,async()=>{
    let aiCalls=0;const opened:string[]=[];
    const bridge={getAiConfig:async()=>{aiCalls++;return {hasApiKey};},processIssueWithByokAi:async()=>{aiCalls++;},openExternalUrl:async(url:string)=>{opened.push(url);}};
    await openTrackerIssue(platform,bug,template,{jiraWorkspaceUrl:'https://team.atlassian.net'},bridge);
    assert.equal(aiCalls,0);assert.equal(opened.length,1);assert.match(decodeURIComponent(opened[0]).replace(/\+/g,' '),/Report: Notes/);
  });
}
test('missing or invalid Jira configuration fails before external or AI calls',async()=>{
  let calls=0;const bridge={openExternalUrl:async()=>{calls++;},getAiConfig:async()=>{calls++;}};
  for(const jiraWorkspaceUrl of ['', 'not-a-url'])await assert.rejects(openTrackerIssue('Jira',bug,template,{jiraWorkspaceUrl},bridge),/Configure your Jira/);
  assert.equal(calls,0);
});
