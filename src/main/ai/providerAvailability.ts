import { AiPublicError } from '../../shared/aiError';
import { GEMINI_BASE_URL, isAiProviderEnabled } from '../../shared/features';
import type { AiProvider } from '../../shared/types';
import type { BugPocketDatabase } from '../database';
import { normalizeByokBaseUrl } from './byokEndpoint';

export function assertAiProviderAvailable(provider: AiProvider | 'Ollama'): void {
  if (!isAiProviderEnabled(provider)) throw new AiPublicError('AI_PROVIDER_UNAVAILABLE');
}

export function validateEnabledAiEndpoint(provider: AiProvider, value: string): string {
  assertAiProviderAvailable(provider);
  const baseUrl = normalizeByokBaseUrl(value);
  if (!baseUrl) throw new AiPublicError('AI_BASE_URL_REQUIRED');
  if (provider === 'Gemini' && baseUrl !== GEMINI_BASE_URL) {
    throw new AiPublicError('AI_PROVIDER_UNAVAILABLE');
  }
  return baseUrl;
}

export function assertConfiguredAiTriageAvailable(database: Pick<BugPocketDatabase,
  'getByokAiProvider' | 'getByokAiBaseUrl' | 'getEncryptedByokAiApiKeys' | 'getAiTriageEnabled'>): void {
  const provider = database.getByokAiProvider();
  assertAiProviderAvailable(provider);
  if (database.getEncryptedByokAiApiKeys()[provider]) {
    validateEnabledAiEndpoint(provider, database.getByokAiBaseUrl());
  } else if (database.getAiTriageEnabled()) {
    assertAiProviderAvailable('Ollama');
  }
}
