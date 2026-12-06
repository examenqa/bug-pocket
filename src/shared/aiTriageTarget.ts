import type { AiTriageTarget } from './types';

export function sameAiTriageTarget(left: AiTriageTarget | null, right: AiTriageTarget | null): boolean {
  return left === right || (left !== null && right !== null
    && left.provider === right.provider && left.endpoint === right.endpoint
    && left.model === right.model && left.workspaceId === right.workspaceId
    && left.fallbackModels.length === right.fallbackModels.length
    && left.fallbackModels.every((model, index) => model === right.fallbackModels[index]));
}
