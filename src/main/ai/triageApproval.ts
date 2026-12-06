import { AiPublicError } from '../../shared/aiError';
import { sameAiTriageTarget } from '../../shared/aiTriageTarget';
import { normalizeOllamaModelName, OLLAMA_CHAT_URL } from '../../shared/ollamaModel';
import type { AiTriageApproval, AiTriageBugPayload, AiTriageTarget } from '../../shared/types';
import type { BugPocketDatabase } from '../database';
import { buildRendererByokAiConfig } from './byokConfigResponse';
import { byokChatCompletionsUrl } from './byokEndpoint';
import { getChatModelOrder } from './openAiCompatibleChat';

type TargetDatabase = Parameters<typeof buildRendererByokAiConfig>[0]
  & Pick<BugPocketDatabase, 'getCurrentWorkspaceId' | 'getAiTriageEnabled' | 'getOllamaModelName'>;

export function getConfiguredAiTriageTarget(database: TargetDatabase): AiTriageTarget | null {
  const workspaceId = database.getCurrentWorkspaceId();
  const byok = buildRendererByokAiConfig(database);
  if (byok.hasApiKey) {
    const endpoint = byokChatCompletionsUrl(byok.baseUrl);
    const [model, ...fallbackModels] = getChatModelOrder(byok.provider, byok.modelId);
    if (!model) throw new AiPublicError('AI_MODEL_REQUIRED');
    return { workspaceId, provider: byok.provider, endpoint, model, fallbackModels };
  }
  if (!database.getAiTriageEnabled()) return null;
  return {
    workspaceId,
    provider: 'Ollama',
    endpoint: OLLAMA_CHAT_URL,
    model: normalizeOllamaModelName(database.getOllamaModelName()),
    fallbackModels: []
  };
}

export function assertAiTriageApproval(
  database: TargetDatabase & Pick<BugPocketDatabase, 'getBug'>,
  payload: AiTriageBugPayload,
  approval: AiTriageApproval
): void {
  let currentTarget: AiTriageTarget | null;
  try {
    currentTarget = getConfiguredAiTriageTarget(database);
  } catch {
    throw new AiPublicError('AI_TRIAGE_CONFIRMATION_CHANGED');
  }
  if (!sameAiTriageTarget(approval.target, currentTarget) || payload.id === undefined) {
    throw new AiPublicError('AI_TRIAGE_CONFIRMATION_CHANGED');
  }

  const report = database.getBug(payload.id);
  const approvedAttachment = approval.attachment;
  const firstAttachment = report?.attachments[0];
  if (!report || payload.attachment_id !== approvedAttachment?.id.toString()
    || (approvedAttachment && (firstAttachment?.id !== approvedAttachment.id
      || firstAttachment.content_hash !== approvedAttachment.contentHash
      || firstAttachment.file_extension !== approvedAttachment.fileExtension))) {
    throw new AiPublicError('AI_TRIAGE_CONFIRMATION_CHANGED');
  }
}
