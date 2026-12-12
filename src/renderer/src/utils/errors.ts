import { getAiErrorMessage } from '../../../shared/aiError';
import { friendlyError } from '../../../shared/userErrors';

export function parseErrorForUI(error: unknown): string {
  return friendlyError(error, getAiErrorMessage('AI_FAILED'));
}
