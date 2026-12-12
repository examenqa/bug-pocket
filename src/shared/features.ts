// EXA-151: Keep sync and Supabase dormant. Existing local databases and backups still use their metadata.
export const CLOUD_SYNC_ENABLED = false;

export const ENABLED_AI_PROVIDERS = ['Gemini'] as const;
export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

export function isAiProviderEnabled(provider: unknown): boolean {
  return ENABLED_AI_PROVIDERS.some(enabled => enabled === provider);
}
