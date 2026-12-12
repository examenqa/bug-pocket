import type { IpcMain } from 'electron';
import { AiPublicError, getAiErrorMessage, parseAiErrorCode, serializeAiError } from '../../shared/aiError';
import { messages, UserError, validationMessage } from '../../shared/userErrors';

type LogFailure = (error: unknown) => void;

export function publicFailure(error: unknown, logFailure: LogFailure) {
  if (error instanceof UserError) return { code: error.code, message: messages[error.code] };
  if (error instanceof AiPublicError) {
    const code = parseAiErrorCode(serializeAiError(error)) ?? 'AI_FAILED';
    return { code, message: getAiErrorMessage(code) };
  }
  if (error instanceof TypeError) {
    const message = validationMessage(error.message);
    if (message) return { code: 'INVALID_INPUT', message };
  }
  logFailure(error);
  return { code: 'UNEXPECTED', message: messages.UNEXPECTED };
}

// Handle both synchronous and asynchronous exceptions outside the trusted-sender and
// validation checks. Returning a typed failure keeps Electron from serializing the stack.
export function withFriendlyErrors(ipc: Pick<IpcMain, 'handle'>, logFailure: LogFailure): Pick<IpcMain, 'handle'> {
  return {
    handle(channel, listener) {
      ipc.handle(channel, async (event, ...args) => {
        try {
          return await listener(event, ...args);
        } catch (error) {
          return { bugPocketFailure: publicFailure(error, logFailure) };
        }
      });
    }
  };
}
