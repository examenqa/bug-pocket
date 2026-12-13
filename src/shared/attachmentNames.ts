import type { Attachment, BugDetails } from './types';

const month = new Intl.DateTimeFormat('en-US', { month: 'short' });

function sourceLabel(source: string): string {
  switch (source?.toLowerCase()) {
    case 'snip': return 'Snip';
    case 'screenshot':
    case 'full_screen':
    case 'full screen':
    case 'full-screen':
    case 'fullscreen': return 'Full screen';
    case 'clipboard':
    case 'paste':
    case 'pasted': return 'Pasted';
    default: return 'Imported';
  }
}

export function removalQuestion(attachment: Attachment, reportId: string): string {
  const date = new Date(attachment.captured_at || attachment.created_at);
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  const source = sourceLabel(attachment.capture_source ?? attachment.source_type).toLowerCase();
  const earlier = (attachment.version_count ?? 1) - 1;
  const versions = earlier ? ` and its ${earlier} earlier version${earlier === 1 ? '' : 's'}` : '';
  return `Remove the ${time} ${source}${versions} from ${reportId}?`;
}

export function screenshotLabel(attachment: Attachment, number: number): string {
  const source = sourceLabel(attachment.capture_source ?? attachment.source_type);
  const name = `Screenshot ${number} · ${source}`;
  const date = new Date(attachment.created_at);
  if (Number.isNaN(date.getTime())) return name;
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${name} · ${date.getDate()} ${month.format(date)}, ${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

export function screenshotDownloadName(report: BugDetails, attachmentId: number): string | null {
  const index = report.attachments.findIndex(item => item.id === attachmentId);
  if (index < 0) return null;
  // A restored report's issue key must never introduce a path component.
  const key = /^[a-z0-9_-]+$/i.test(report.issue_key || '') ? report.issue_key : `BUG-${report.id}`;
  return `${key} Screenshot ${index + 1}.png`;
}
