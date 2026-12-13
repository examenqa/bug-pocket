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

const pad = (value: number) => String(value).padStart(2, '0');

export function captureStamp(date: Date, seconds = false): string {
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day} ${pad(date.getHours())}${pad(date.getMinutes())}${seconds ? pad(date.getSeconds()) : ''}`;
}

function captureDate(item: Attachment): Date {
  const time = Date.parse(item.captured_at ?? '');
  return new Date(Number.isFinite(time) ? time : item.created_at);
}

// Resolve clashes once per report using the same local clock as the captions.
// Each history contributes just its final image, identified by the Original.
export function reportScreenshots(histories: Attachment[][]): Attachment[] {
  const minutes = new Map<string, number>();
  const seconds = new Map<string, number>();
  const captures = histories.map(versions => {
    const original = versions[0];
    const item = {
      ...versions[versions.length - 1],
      original_id: original.id,
      capture_source: original.source_type,
      captured_at: original.created_at,
      version_count: versions.length
    };
    const date = captureDate(item);
    const minute = captureStamp(date);
    const second = captureStamp(date, true);
    minutes.set(minute, (minutes.get(minute) ?? 0) + 1);
    seconds.set(second, (seconds.get(second) ?? 0) + 1);
    return { item, minute, second, time: date.getTime() };
  });
  captures.sort((a, b) => a.time - b.time || a.item.original_id - b.item.original_id);
  return captures.map(({ item, minute, second }) => ({
    ...item,
    show_seconds: minutes.get(minute)! > 1,
    // A position within the group would change when a sibling is removed.
    capture_suffix: seconds.get(second)! > 1 ? item.original_id.toString(36).toUpperCase() : undefined
  }));
}

export function screenshotLabel(item: Attachment): string {
  const source = sourceLabel(item.capture_source ?? item.source_type);
  const date = captureDate(item);
  if (Number.isNaN(date.getTime())) return source;
  const year = date.getFullYear() === new Date().getFullYear() ? '' : ` ${date.getFullYear()}`;
  const hours = date.getHours();
  const seconds = item.show_seconds ? `:${pad(date.getSeconds())}` : '';
  const time = `${hours % 12 || 12}:${pad(date.getMinutes())}${seconds} ${hours < 12 ? 'AM' : 'PM'}`;
  const suffix = item.capture_suffix ? ` · ${item.capture_suffix}` : '';
  return `${source} · ${date.getDate()} ${month.format(date)}${year}, ${time}${suffix}`;
}

export function removalQuestion(attachment: Attachment, reportId: string): string {
  const earlier = (attachment.version_count ?? 1) - 1;
  const versions = earlier ? ` and its ${earlier} earlier version${earlier === 1 ? '' : 's'}` : '';
  return `Remove “${screenshotLabel(attachment)}”${versions} from ${reportId}?`;
}

export function screenshotDownloadName(report: BugDetails, attachmentId: number): string | null {
  const item = report.attachments.find(row => row.id === attachmentId);
  if (!item) return null;
  // A restored report's issue key must never introduce a path component.
  const key = /^[a-z0-9_-]+$/i.test(report.issue_key || '') ? report.issue_key : `BUG-${report.id}`;
  const date = captureDate(item);
  const stamp = Number.isNaN(date.getTime()) ? item.original_id ?? item.id : captureStamp(date, item.show_seconds);
  const suffix = item.capture_suffix ? `-${item.capture_suffix}` : '';
  return `${key} ${stamp}${suffix}.png`;
}
