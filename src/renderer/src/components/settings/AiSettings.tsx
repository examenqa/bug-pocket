import { useToast } from '../shared/ToastContext';
import { settingsTitles } from '../../../../shared/navigation';
import { AiPublicError } from '../../../../shared/aiError';
import { friendlyError } from '../../../../shared/userErrors';
import { ConfirmButton } from '../shared/ConfirmAction';
import React, { useEffect, useRef, useState } from 'react';
import type { AiByokConfig, AiConfigSaveInput, AiProvider } from '../../../../shared/types';
import { ENABLED_AI_PROVIDERS, GEMINI_BASE_URL, isAiProviderEnabled } from '../../../../shared/features';
import { normalizeOllamaModelName } from '../../../../shared/ollamaModel';

interface AiSettingsProps {
  mutationReady: boolean;
  refresh: () => Promise<void>;
}

const legacyDefaultPrompts = [
  'You are a Senior QA Engineer. Analyze the user\'s text and the provided Base64 screenshot. Identify exact UI elements, button states, and error messages. You MUST generate the following details as a strict JSON object with exactly these keys:\n\ntitle: A strict limit of 50 characters maximum (5-7 words). Do not include error codes or lengthy descriptions here.\n\nbugNote: A highly detailed description of the failure and visual UI state.\n\nstepsToReproduce: You MUST write 3 to 5 numbered steps reverse-engineered from the visual context. NEVER leave this blank and NEVER use placeholders. Assume the logical journey required to reach the screen.\n\nexpectedResult: What should have happened.\n\nactualResult: What actually happened.\nDo not output any markdown outside this JSON object.',
  'You are a Senior QA Engineer. Rewrite the tester input as a concise, professional issue report. Preserve confirmed facts, do not invent unsupported details, and use clear Markdown suitable for issue trackers.',
  'You are an expert QA Engineer. Expand the user\'s input into a highly descriptive, comprehensive bug report. Do not truncate details. You must respond ONLY with a valid JSON object using exactly these keys: bugNote, stepsToReproduce, expectedResult, actualResult. Do not include any conversational text or markdown formatting outside of the JSON object.',
  'You are a QA Engineer writing strictly for internal developers. Never explain what the application does. Extract the details into a strict JSON object with exactly these keys: title (a concise technical summary), bugNote (only the core description of the issue), stepsToReproduce, expectedResult, actualResult. Do not output any markdown outside this JSON object.',
  'You are an expert QA Engineer writing for internal developers. Analyze the user\'s text and the provided screenshot. Extract missing details (e.g., specific error codes, visible UI state, device/browser context) directly from the image if present. Extract the details into a strict JSON object with exactly these keys: title, bugNote, stepsToReproduce, expectedResult, actualResult. Do not output any markdown outside this JSON object.',
  'You are a Senior QA Engineer. Analyze the user\'s text and the provided Base64 screenshot. You must be highly descriptive. Identify the exact UI elements, button states, and error messages visible in the image. Expand the user\'s brief notes into a comprehensive, professional bug report. Extract the details into a strict JSON object with exactly these keys: title (a concise technical summary), bugNote (a highly detailed description of the failure and visual UI state), stepsToReproduce (numbered, granular steps), expectedResult, actualResult. Do not output any markdown outside this JSON object.',
  'You are a Senior QA Engineer. Analyze the user\'s text and the provided Base64 screenshot. You must be highly descriptive. Identify the exact UI elements, button states, and error messages visible in the image. If explicit steps to reproduce are missing, reverse-engineer the logical user journey required to reach the failed state shown in the UI. Extract the details into a strict JSON object with exactly these keys: title, bugNote, stepsToReproduce (numbered, granular steps), expectedResult, actualResult. Do not output any markdown outside this JSON object.',
  'You are a Senior QA Engineer. Analyze the user\'s text and the provided Base64 screenshot. Identify exact UI elements, button states, and error messages. You MUST generate the following details as a strict JSON object with exactly these keys:\n\ntitle: A strict limit of 100 characters maximum (7-10 words). Do not include error codes or lengthy descriptions here.\n\nbugNote: A highly detailed description of the failure and visual UI state.\n\nstepsToReproduce: You MUST write 3 to 5 numbered steps reverse-engineered from the visual context. NEVER leave this blank and NEVER use placeholders. Assume the logical journey required to reach the screen.\n\nexpectedResult: What should have happened.\n\nactualResult: What actually happened.\nDo not output any markdown outside this JSON object.'
];
const defaultPrompt = `You are a Senior QA Engineer analyzing a user's text and a provided Base64 screenshot. Identify exact UI elements, button states, and error messages.

You MUST generate the output as a strict, valid JSON object using exactly the structure below. Do not output any markdown, code blocks, or text outside of this JSON object.

{
"title": "A strict limit of 75 characters maximum (7-10 words). Do not include error codes or lengthy descriptions.",
"bugNote": "A highly detailed description of the failure and visual UI state.",
"stepsToReproduce": [
"Step 1: Infer the necessary preceding actions based on standard UI/UX patterns leading to this state.",
"Step 2: Explicitly list the interactions.",
"Step 3: State the final action that triggers the issue."
],
"expectedResult": "What should have happened.",
"actualResult": "What actually happened."
}`;

function normalizePrompt(value: string | null | undefined): string {
  const prompt = value?.trim() ?? '';
  return !prompt || legacyDefaultPrompts.includes(prompt) ? defaultPrompt : prompt;
}

const providerPresets: Record<AiProvider, { baseUrl: string; modelId: string }> = {
  OpenAI: {
    baseUrl: 'https://api.openai.com/v1',
    modelId: ''
  },
  Grok: {
    baseUrl: 'https://api.x.ai/v1',
    modelId: ''
  },
  OpenRouter: {
    baseUrl: 'https://openrouter.ai/api/v1',
    modelId: 'google/gemma-4-31b-it:free'
  },
  Gemini: {
    baseUrl: GEMINI_BASE_URL,
    modelId: 'gemini-3.5-flash'
  },
  'Custom/Local': {
    baseUrl: 'http://localhost:11434/v1',
    modelId: 'qwen3-vl:8b'
  }
};

// Keep native drafts and saves separate from every BYOK field and key operation.
export function NativeOllamaSettings({ mutationReady, refresh }: AiSettingsProps) {
  const showToast = useToast();
  const [enabled, setEnabled] = useState(false);
  const [modelName, setModelName] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const mounted = useRef(false);
  const readGeneration = useRef(0);
  const savingRef = useRef(false);
  const draftDirty = useRef(false);
  const modelEdited = useRef(false);
  const reloadNativeSettings = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    mounted.current = true;
    const loadNativeSettings = async (): Promise<void> => {
      const generation = ++readGeneration.current;
      try {
        const settings = await window.bugPocket.getSettings();
        if (!mounted.current || generation !== readGeneration.current) return;
        if (!settings || typeof settings.aiTriageEnabled !== 'boolean' || typeof settings.ollamaModelName !== 'string') {
          throw new Error('Invalid native Ollama settings response.');
        }
        if (!draftDirty.current && !savingRef.current) {
          setEnabled(settings.aiTriageEnabled);
          setModelName(settings.ollamaModelName);
        }
        setLoaded(true);
        setError('');
      } catch {
        if (!mounted.current || generation !== readGeneration.current) return;
        setLoaded(false);
        setError('Unable to read native Ollama settings. Reopen AI Processing to try again.');
      }
    };
    reloadNativeSettings.current = loadNativeSettings;
    const unsubscribe = window.bugPocket.onSettingsChanged(() => { void loadNativeSettings(); });
    void loadNativeSettings();
    return () => {
      mounted.current = false;
      ++readGeneration.current;
      reloadNativeSettings.current = null;
      unsubscribe();
    };
  }, []);

  const saveNativeSettings = async (): Promise<void> => {
    if (!mutationReady || !loaded || savingRef.current) return;
    // Empty is the existing IPC retain-model sentinel, never an edited replacement.
    let replacement = '';
    try {
      if (modelEdited.current) {
        if (!modelName.trim()) {
          setError('Enter an Ollama model name.');
          return;
        }
        replacement = normalizeOllamaModelName(modelName);
      }
    } catch (caught) {
      setError(friendlyError(caught));
      return;
    }
    savingRef.current = true;
    ++readGeneration.current;
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const saved = await window.bugPocket.updateAiTriageOptions(enabled, replacement);
      if (!mounted.current) return;
      setEnabled(saved.enabled);
      setModelName(saved.modelName);
      draftDirty.current = false;
      modelEdited.current = false;
      setStatus('Native Ollama settings saved.');
      await refresh();
      showToast('Native Ollama settings saved.');
    } catch {
      if (mounted.current) setError('Unable to save native Ollama settings. Check the model name and try again.');
    } finally {
      savingRef.current = false;
      if (mounted.current) {
        setSaving(false);
        // A notification may have resolved while Save protected its drafts.
        // Reconcile after releasing that guard so a cross-window update is not lost.
        void reloadNativeSettings.current?.();
      }
    }
  };

  return (
    <div className="panel ai-processing-panel">
      <div className="panel-heading">
        <div>
          <h2>Native Ollama</h2>
          <p className="settings-helper">A saved key for the active BYOK provider takes precedence. Native Ollama is used only when no active BYOK key is saved and this option is enabled.</p>
        </div>
      </div>
      <label>
        <input type="checkbox" checked={enabled} disabled={!loaded || saving || !mutationReady} onChange={(event) => { draftDirty.current = true; setEnabled(event.target.checked); }} />
        Enable native Ollama triage
      </label>
      <label>
        <span>Native Ollama model</span>
        <input value={modelName} disabled={!loaded || saving || !mutationReady} onChange={(event) => { draftDirty.current = true; modelEdited.current = true; setModelName(event.target.value); }} placeholder="qwen3-vl:8b" />
      </label>
      <p className="settings-helper">Uses Ollama's native chat API. Saving only stores these options; it does not check or start Ollama, install or pull a model, or generate content. Enablement does not confirm that Ollama or the named model is available.</p>
      <div className="sync-action-row">
        <button className="primary" type="button" disabled={!loaded || saving || !mutationReady} onClick={() => void saveNativeSettings()}>{saving ? 'Saving...' : 'Save Native Ollama Settings'}</button>
        {status && <span className="sync-test-result success" role="status">{status}</span>}
        {error && <span className="sync-test-result warning" role="alert">{error}</span>}
      </div>
    </div>
  );
}

export function AiSettings({ mutationReady, refresh }: AiSettingsProps) {
  const showToast = useToast();
  const [provider, setProvider] = useState<AiProvider>(ENABLED_AI_PROVIDERS[0]);
  const baseUrl = providerPresets[provider].baseUrl;
  const [modelId, setModelId] = useState(providerPresets[ENABLED_AI_PROVIDERS[0]].modelId);
  const [apiKey, setApiKey] = useState('');
  const [configuredProviders, setConfiguredProviders] = useState<Partial<Record<AiProvider, boolean>>>({});
  const [customSystemPrompt, setCustomSystemPrompt] = useState(defaultPrompt);
  const [isEditingPrompt, setIsEditingPrompt] = useState(false);
  const [promptBeforeEdit, setPromptBeforeEdit] = useState(defaultPrompt);
  const promptTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const hasApiKey = Boolean(configuredProviders[provider]);

  const loadConfig = async (): Promise<void> => {
    const config = (await window.bugPocket.getAiConfig()) as AiByokConfig;
    const selectedProvider = isAiProviderEnabled(config.provider) ? config.provider : ENABLED_AI_PROVIDERS[0];
    setProvider(selectedProvider);
    setModelId((selectedProvider === config.provider && config.modelId) || providerPresets[selectedProvider].modelId);
    setConfiguredProviders(config.configuredProviders);
    const normalizedPrompt = normalizePrompt(config.customSystemPrompt);
    setCustomSystemPrompt(normalizedPrompt);
    setPromptBeforeEdit(normalizedPrompt);
    setIsEditingPrompt(false);
    setApiKey('');
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  useEffect(() => {
    if (!isEditingPrompt) return;
    window.setTimeout(() => promptTextareaRef.current?.focus(), 0);
  }, [isEditingPrompt]);

  const chooseProvider = (nextProvider: AiProvider): void => {
    if (!isAiProviderEnabled(nextProvider)) return;
    setProvider(nextProvider);
    setModelId(providerPresets[nextProvider].modelId);
    setApiKey('');
    setStatus('');
    setError('');
  };

  const saveConfig = async (clearApiKey = false): Promise<void> => {
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const cleanedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
      const cleanedModelId = modelId.trim();
      if (!clearApiKey && !cleanedBaseUrl) throw new AiPublicError('AI_BASE_URL_REQUIRED');
      if (!clearApiKey && !cleanedModelId) throw new AiPublicError('AI_MODEL_REQUIRED');
      const replacementKey = apiKey.trim();
      const apiKeyOperation: AiConfigSaveInput['apiKeyOperation'] = clearApiKey
        ? { action: 'clear' }
        : replacementKey
          ? { action: 'replace', value: replacementKey }
          : undefined;
      const config = (await window.bugPocket.saveAiConfig({
        provider,
        baseUrl: clearApiKey ? '' : cleanedBaseUrl,
        modelId: clearApiKey ? '' : cleanedModelId,
        apiKeyOperation,
        customSystemPrompt: clearApiKey ? '' : customSystemPrompt.trim() || defaultPrompt
      })) as AiByokConfig;
      setConfiguredProviders(config.configuredProviders);
      // Clear returns the persisted active configuration, not this provider's draft.
      if (!clearApiKey) {
        setModelId(config.modelId || cleanedModelId);
        const normalizedPrompt = normalizePrompt(config.customSystemPrompt);
        setCustomSystemPrompt(normalizedPrompt);
        setPromptBeforeEdit(normalizedPrompt);
        setIsEditingPrompt(false);
      }
      setApiKey('');
      await refresh();
      if (clearApiKey) return;
      setStatus('AI Processing settings saved.');
      showToast('AI Processing settings saved.');
      window.setTimeout(() => setStatus(''), 1800);
    } catch (caught) {
      if (clearApiKey) throw caught;
      setError(friendlyError(caught));
    } finally {
      setSaving(false);
    }
  };

  const beginPromptEdit = (): void => {
    setPromptBeforeEdit(customSystemPrompt);
    setIsEditingPrompt(true);
  };

  const cancelPromptEdit = (): void => {
    setCustomSystemPrompt(promptBeforeEdit);
    setIsEditingPrompt(false);
  };

  const savePromptEdit = async (): Promise<void> => {
    await saveConfig(false);
  };

  const resetPrompt = (): void => {
    setCustomSystemPrompt(defaultPrompt);
    if (!isEditingPrompt) setPromptBeforeEdit(defaultPrompt);
  };

  return (
    <div className="settings-tab-stack">
      {isAiProviderEnabled('Ollama') && <NativeOllamaSettings mutationReady={mutationReady} refresh={refresh} />}
      <div className="panel ai-processing-panel">
        <div className="panel-heading">
          <div>
            <h2>{settingsTitles.ai}</h2>
            <p className="settings-helper">Bug Pocket stores your API key encrypted on this PC and only uses AI for explicit issue formatting or triage actions.</p>
          </div>
        </div>

        <div className="ai-processing-grid ai-processing-grid-three">
          <label>
            <span>Provider preset</span>
            <select value={provider} onChange={(event) => chooseProvider(event.target.value as AiProvider)} disabled={saving || !mutationReady}>
              {ENABLED_AI_PROVIDERS.map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>
            <span>Base URL</span>
            <input value={baseUrl} readOnly />
          </label>
          <label>
            <span>Model ID</span>
            <input value={modelId} onChange={(event) => setModelId(event.target.value)} disabled={saving || !mutationReady} placeholder={providerPresets[provider].modelId} />
          </label>
        </div>

        <div className="ai-prompt-field">
          <div className="ai-api-key-label-row">
            <label htmlFor="ai-api-key-input">API key {hasApiKey && <em>✓ Key saved</em>}</label>
            {provider === 'Gemini' && (
              <span className="settings-helper ai-api-key-helper">
                <a href="https://aistudio.google.com/app/apikey" onClick={event => {
                  event.preventDefault();
                  void window.bugPocket.openExternalUrl(event.currentTarget.href);
                }}>Get an API key from Google AI Studio.</a>
              </span>
            )}
          </div>
          <div className="ai-key-controls">
            <input
              id="ai-api-key-input"
              type="password"
              value={apiKey}
              autoComplete="off"
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={hasApiKey ? 'Key saved. Paste a new key to replace it.' : 'Paste your API key'}
              disabled={saving || !mutationReady}
            />
            <ConfirmButton disabled={saving || !mutationReady || !hasApiKey}
              question={`Clear the saved ${provider} API key from this PC?`} confirmLabel="Clear key"
              success={`${provider} API key cleared.`} onConfirm={() => saveConfig(true)}>Clear Key</ConfirmButton>
          </div>
        </div>

        <div className="settings-warning ai-privacy-warning"><span aria-hidden="true">⚠️</span> Free and paid Gemini keys both work. On the free tier, Google's terms allow it to log and review your inputs, including screenshots and bug text, to improve its models. For confidential, proprietary or unreleased work, use a paid key.</div>

        <div className="ai-prompt-field ai-system-prompt-field">
          <span className="ai-prompt-label-row">
            <label htmlFor="ai-system-prompt">Custom System Prompt</label>
            <span className="ai-prompt-button-group">
              <ConfirmButton className="ai-prompt-action-button" disabled={saving || !mutationReady}
                question="Reset the system prompt to its default?" details="This replaces the text in the editor."
                confirmLabel="Reset prompt" success="Prompt reset in the editor" onConfirm={resetPrompt}>Reset to Default</ConfirmButton>
              {!isEditingPrompt ? (
                <button className="ai-prompt-action-button" type="button" disabled={saving || !mutationReady} onClick={beginPromptEdit}>Edit Context</button>
              ) : (
                <>
                  <button className="ai-prompt-action-button primary" type="button" disabled={saving || !mutationReady} onClick={() => void savePromptEdit()}>Save</button>
                  <button className="ai-prompt-action-button" type="button" disabled={saving} onClick={cancelPromptEdit}>Cancel</button>
                </>
              )}
            </span>
          </span>
          <textarea
            id="ai-system-prompt"
            rows={7}
            ref={promptTextareaRef}
            value={customSystemPrompt}
            onChange={(event) => setCustomSystemPrompt(event.target.value)}
            readOnly={!isEditingPrompt}
            aria-readonly={!isEditingPrompt}
            disabled={saving || !mutationReady}
            className={!isEditingPrompt ? 'readonly' : ''}
            placeholder="Return only the strict JSON object."
          />
        </div>

        <div className="sync-action-row">
          <button className="primary" type="button" disabled={saving || !mutationReady} onClick={() => void saveConfig(false)}>{saving ? 'Saving...' : 'Save AI Settings'}</button>
          {status && <span className="sync-test-result success" role="status">{status}</span>}
          {error && <span className="sync-test-result warning" role="alert">{error}</span>}
        </div>
      </div>
    </div>
  );
}
