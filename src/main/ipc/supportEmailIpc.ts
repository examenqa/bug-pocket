import type { SupportEmailResult } from '../../shared/types';
import { SUPPORT_EMAIL_RECIPIENT } from '../../shared/supportFeedback';
import type { SecureIpcRegistrar } from './secureIpc';

export const supportEmailChannel = 'support:openEmail';

// shell.openExternal limits the complete URL to 2,081 characters on Windows.
const maxMailtoLength = 2081;

export function registerSupportEmailIpc(
  ipc: SecureIpcRegistrar,
  requestComposer: (uri: string) => Promise<void>,
  copyText: (text: string) => void
): void {
  ipc.handle(supportEmailChannel, async (_event, report: string): Promise<SupportEmailResult> => {
    const uri = 'mailto:' + SUPPORT_EMAIL_RECIPIENT + '?subject=' + encodeURIComponent('Bug Pocket report');
    try {
      const prefilled = uri + '&body=' + encodeURIComponent(report);
      const copied = prefilled.length > maxMailtoLength;
      if (copied) copyText(report);
      await requestComposer(copied ? uri : prefilled);
      return { requested: true, copied };
    } catch {
      return {
        requested: false,
        error: 'Could not request an email composer. Your report is kept. Copy it and email valisheik@examenqa.com manually.'
      };
    }
  });
}
