import type { BugPocketApi } from '../../../preload';
import type { BugDetails, ReportTemplate } from '../../../shared/types';
import { defaultReportTemplates } from '../../../shared/reportTemplates';
import { formatStepsAsNumberedList } from '../utils/formatSteps';

export type IssuePlatformLink = 'Linear' | 'Jira';

interface IssueDeepLinkOptions {
  jiraWorkspaceUrl?: string | null;
}

interface TrackerHandoffOptions extends IssueDeepLinkOptions {
  workspaceId: string | null;
  showToast(message: string, variant?: 'success' | 'error'): void;
}

const linearPriorities = new Map([
  ['critical', 'Urgent'],
  ['high', 'High'],
  ['medium', 'Medium'],
  ['low', 'Low']
]);

export function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
}

export function generateReport(bug: BugDetails, template?: ReportTemplate): string {
  const attachments = bug.attachments.length ? `${bug.attachments.length} attachment${bug.attachments.length === 1 ? '' : 's'} included in Bug Pocket.` : '[No attachments]';
  const environmentBlock = [
    ['Application', bug.application_name], ['Module', bug.module_name], ['Environment', bug.environment],
    ['Device', bug.device], ['Browser', bug.browser], ['User role', bug.user_role]
  ].filter(([, value]) => value?.trim()).map(([label, value]) => `- ${label}: ${value?.trim()}`).join('\n');
  const values: Record<string, string> = {
    title: bug.title || bug.note.split(/\r?\n/)[0] || 'Untitled bug',
    entry_type: bug.entry_type || 'Bug',
    note: bug.note || '[No summary provided]',
    application: bug.application_name || '',
    module: bug.module_name || '',
    environment: bug.environment || '',
    environment_block: environmentBlock || '- Not specified',
    device: bug.device || '',
    browser: bug.browser || '',
    user_role: bug.user_role || '',
    steps: formatStepsAsNumberedList(bug.steps_to_reproduce) || '[Add steps to reproduce]',
    expected: bug.expected_result || '[Add expected result]',
    actual: bug.actual_result || bug.note || '[Add actual result]',
    status: bug.status,
    severity: bug.severity,
    reported: bug.reported ? 'Yes' : 'No',
    issue_id: bug.issue_id || '[Not reported yet]',
    attachments
  };

  values.bugNote = values.note;
  values.stepsToReproduce = values.steps;
  values.expectedResult = values.expected;
  values.actualResult = values.actual;
  const text = template?.template_text ?? defaultReportTemplates['Full Bug Report'];
  return text.replace(/\{\{(\w+)\}\}/g, (token, key) =>
    Object.hasOwn(values, key) ? values[key]?.trim().replace(/\r\n/g, '\n') ?? '' : token);
}

export function buildIssueDeepLink(platform: IssuePlatformLink, bug: BugDetails, body: string, options: IssueDeepLinkOptions = {}): string | null {
  const title = bug.title || bug.note.split(/\r?\n/)[0] || 'Untitled bug';
  const environmentLine = bug.environment ? `Environment: ${bug.environment}` : 'Environment: Not specified';
  const description = body || [bug.note, environmentLine].filter(Boolean).join('\n\n');

  if (platform === 'Linear') {
    const params = new URLSearchParams({ title, description });
    const priority = linearPriorities.get((bug.severity ?? '').trim().toLowerCase());
    if (priority) params.set('priority', priority);
    return `https://linear.new?${params.toString()}`;
  }

  const jiraBaseUrl = getJiraBaseUrl(bug.issue_url) ?? getJiraBaseUrl(options.jiraWorkspaceUrl ?? '');
  if (!jiraBaseUrl) return null;
  const params = new URLSearchParams({ summary: title, description });
  return `${jiraBaseUrl}/secure/CreateIssueDetails!init.jspa?${params.toString()}`;
}

function getJiraBaseUrl(value: string): string | null {
  try {
    const url = new URL(value);
    const hostnameParts = url.hostname.split('.');

    // Matches standard Atlassian Cloud instances (e.g. mycompany.atlassian.net)
    const isAtlassianCloud = url.hostname.endsWith('.atlassian.net');

    // Matches exact segments like 'jira.company.com', preventing 'attacker-jira.com'
    const isSelfHostedJira = hostnameParts.includes('jira');

    if (!isAtlassianCloud && !isSelfHostedJira) return null;

    return url.origin;
  } catch {
    return null; // Fails safely if the URL is completely malformed or empty
  }
}

// Tracker actions are deterministic. AI assistance is available only via explicit AI Triage.
export async function openTrackerIssue(
  platform: IssuePlatformLink,
  bug: BugDetails,
  template: ReportTemplate | undefined,
  options: TrackerHandoffOptions,
  bridge: Pick<BugPocketApi, 'openExternalUrl' | 'copyReportImage'>
): Promise<void> {
  const url = buildIssueDeepLink(platform, bug, generateReport(bug, template), options);
  if (!url) throw new Error('Configure your Jira workspace URL in Settings before opening Jira.');

  if (bug.attachments.length) {
    try {
      await bridge.copyReportImage(bug.id, options.workspaceId);
      options.showToast('Screenshot copied. Press Ctrl+V in the issue description to add it.');
    } catch {
      options.showToast('Unable to copy the screenshot.', 'error');
    }
  }
  await bridge.openExternalUrl(url);
}
