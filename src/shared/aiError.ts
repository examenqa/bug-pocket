/** Public AI failures contain app-owned categories only, never upstream diagnostics. */
const aiErrorMessages = {
  AI_FAILED: 'Something went wrong. Try again.',
  AI_TRIAGE_BLOCKED: 'AI triage is unavailable. Check your access and app state, then retry.',
  AI_TRIAGE_CONFIRMATION_CHANGED: 'The AI request changed. Review it again before sending.',
  AI_PROVIDER_UNAVAILABLE: 'This AI provider is unavailable. Choose a supported provider in settings.',
  AI_AUTH: 'The API key is invalid. Check the key in AI settings.',
  AI_CREDITS: 'There are not enough credits for this request. Check your AI account balance.',
  AI_FORBIDDEN: 'The AI account does not have access to this request. Check its permissions.',
  AI_MODEL_UNAVAILABLE: 'The AI model is unavailable. Check the configured model and account access.',
  AI_RATE_LIMIT: 'The AI request limit was reached. Check your quota or try again later.',
  AI_SERVER: 'The AI provider is having trouble. Try again later.',
  AI_CONNECTION: 'Could not connect to the AI provider. Check the endpoint and connection.',
  AI_KEY_NOT_CONFIGURED: 'AI API key is not configured. Add one in Settings > AI Processing.',
  AI_NOT_CONFIGURED: 'AI triage is not configured. Add a Gemini API key in Settings.',
  AI_BASE_URL_REQUIRED: 'Enter the base URL for your AI provider.',
  AI_BASE_URL_INVALID: 'The provider URL must use HTTPS. Use HTTP only for localhost or a loopback address.',
  AI_BASE_URL_CREDENTIALS: 'Remove credentials from the URL and enter the API key in its own field.',
  AI_BASE_URL_QUERY: 'Remove the query string or fragment from the AI provider URL.',
  AI_MODEL_REQUIRED: 'Enter the model ID for your AI provider.',
  AI_SECURE_STORAGE_UNAVAILABLE: 'Secure key storage is unavailable. Check your Windows profile and try again.',
  AI_REPLACEMENT_KEY_EMPTY: 'Enter a replacement API key or keep the saved key.',
  AI_IMAGE_ENCODING: 'The screenshot could not be prepared. Choose another image and try again.',
  AI_ATTACHMENT_INVALID: 'Choose a screenshot attached to this report.',
  AI_ATTACHMENT_UNAVAILABLE: 'This screenshot is unavailable. Choose another screenshot or send text only.',
  AI_ATTACHMENT_MISSING: 'The screenshot file is missing. Attach it again or send text only.',
  AI_EMPTY_RESPONSE: 'The AI provider returned an unreadable or empty response. Try again.',
  AI_NATIVE_CONNECTION: 'Could not connect to Ollama. Check that it is running locally and try again.',
  AI_NATIVE_MODEL_INVALID: 'Invalid Ollama model name. Use only alphanumeric characters, hyphens, colons, underscores, and periods.',
  AI_NATIVE_MODEL_UNAVAILABLE: 'Ollama model is not available locally. Check the configured model.',
  AI_NATIVE_RESOURCE: 'Ollama hardware or runtime error. Check the local model and available resources.',
  AI_NATIVE_RESPONSE_INVALID: 'Ollama returned an invalid response. Check the configured model and retry.',
  AI_NATIVE_FAILED: 'Ollama triage failed. Check the local service and model, then retry.'
} as const;

export function isAiErrorMessage(value: string): boolean {
  return Object.values<string>(aiErrorMessages).includes(value);
}

export type AiErrorCode = keyof typeof aiErrorMessages;

// Trust is attached to the actual constructed instance, not forgeable public fields.
const ownedErrorCodes = new WeakMap<object, AiErrorCode>();

function isAiErrorCode(value: unknown): value is AiErrorCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(aiErrorMessages, value);
}

export function getAiErrorMessage(code: unknown): string {
  return aiErrorMessages[isAiErrorCode(code) ? code : 'AI_FAILED'];
}

export class AiPublicError extends Error {
  constructor(code: AiErrorCode) {
    const safeCode = isAiErrorCode(code) ? code : 'AI_FAILED';
    super(getAiErrorMessage(safeCode));
    this.name = 'AiPublicError';
    ownedErrorCodes.set(this, safeCode);
  }
}

/** Only locally constructed errors retain their category across the main boundary. */
export function serializeAiError(error: unknown): string {
  const code = error !== null && (typeof error === 'object' || typeof error === 'function')
    ? ownedErrorCodes.get(error) ?? 'AI_FAILED'
    : 'AI_FAILED';
  return JSON.stringify({ code });
}

/** Decode only the finite wire category, never arbitrary provider objects or text. */
export function parseAiErrorCode(value: unknown): AiErrorCode | null {
  try {
    const serialized = typeof value === 'string' ? value : value instanceof Error ? value.message : null;
    if (typeof serialized !== 'string' || serialized.length > 128) return null;
    const parsed: unknown = JSON.parse(serialized);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const keys = Object.keys(parsed);
    if (keys.length !== 1 || keys[0] !== 'code') return null;
    const code = (parsed as { code?: unknown }).code;
    return isAiErrorCode(code) ? code : null;
  } catch {
    return null;
  }
}

/** Read a bounded wire category; never display provider-controlled text or details. */
export function parseAiErrorMessage(value: unknown): string | null {
  const code = parseAiErrorCode(value);
  return code === null ? null : getAiErrorMessage(code);
}

/** Numeric status is used for classification; no upstream response field is trusted. */
export function providerErrorCode(status: number): AiErrorCode {
  if (status === 401) return 'AI_AUTH';
  if (status === 402) return 'AI_CREDITS';
  if (status === 403) return 'AI_FORBIDDEN';
  if (status === 404) return 'AI_MODEL_UNAVAILABLE';
  if (status === 429) return 'AI_RATE_LIMIT';
  if (Number.isInteger(status) && status >= 500 && status <= 599) return 'AI_SERVER';
  return 'AI_FAILED';
}
