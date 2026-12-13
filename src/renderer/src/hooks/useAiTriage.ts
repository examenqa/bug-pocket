import { screenshotLabel } from '../../../shared/attachmentNames';
import { Dispatch, MutableRefObject, SetStateAction, useEffect, useRef, useState } from 'react';
import { messages } from '../../../shared/userErrors';
import type { ToastAction } from '../components/shared/ToastBanner';
import type { AiOriginal, AiTriageBugPayload, AiTriageTarget, Attachment, BugDetails, SettingsData } from '../../../shared/types';
import { parseAiErrorCode } from '../../../shared/aiError';
import { abortable } from '../../../shared/aiRequest';
import { sameAiTriageTarget } from '../../../shared/aiTriageTarget';
import { AI_FIELDS, LatestAiRequest, aiPatch, mergeAiPatch, originalFields, type AiField, type AiFieldVersions } from '../utils/aiDraft';
import { parseErrorForUI } from '../utils/errors';
import { getEntryDisplay } from '../utils/display';
import type { AiTriageStatus } from '../utils/bugUpdate';
import { AiReadinessMonitor, aiConfigurationReady, type AiReadiness } from '../utils/aiReadiness';

interface UseAiTriageOptions {
  bug: BugDetails | null;
  bugRef: MutableRefObject<BugDetails | null>;
  settings: SettingsData;
  developerReadOnly: boolean;
  setBug: Dispatch<SetStateAction<BugDetails | null>>;
  markDirty(): void;
  showToast(message: string, variant?: 'success' | 'info' | 'error', action?: ToastAction): void;
}

interface AiConfirmation {
  target: AiTriageTarget;
  attachment: Attachment | null;
  payload: AiTriageBugPayload;
  refinementNote: string;
  refreshed: boolean;
  version: number;
}

export function useAiTriage({
  bug,
  bugRef,
  settings,
  developerReadOnly,
  setBug,
  markDirty,
  showToast
}: UseAiTriageOptions) {
  const [aiStatus, setAiStatus] = useState<AiTriageStatus>('idle');
  const [aiReadiness, setAiReadiness] = useState<AiReadiness>({ status: 'unknown' });
  const readinessMonitor = useRef<AiReadinessMonitor | null>(null);
  const [showAiRefinement, setShowAiRefinement] = useState(false);
  const [aiRefinementNote, setAiRefinementNote] = useState('');
  const [aiConfirmation, setAiConfirmation] = useState<AiConfirmation | null>(null);
  const [checkingAiConfirmation, setCheckingAiConfirmation] = useState(false);
  const [aiAnnouncement, setAiAnnouncement] = useState('');
  const confirmation = useRef<AiConfirmation | null>(null);
  const confirmationCheck = useRef<symbol | null>(null);
  const confirmationVersion = useRef(0);
  const currentView = useRef({ settings, developerReadOnly });
  currentView.current = { settings, developerReadOnly };
  const requestBusy = useRef<false | 'triage' | 'refinement'>(false);
  const requests = useRef(new LatestAiRequest(id => { void window.bugPocket.cancelAiRequest(id).catch(() => {}); }));
  const undo = useRef<AbortController>();
  const fieldVersions = useRef<AiFieldVersions>({});

  const cancelAi = (): void => {
    if (!requestBusy.current) return;
    requests.current.cancel();
    setAiStatus(requestBusy.current === 'refinement' ? 'completed' : 'idle');
    setAiAnnouncement('AI request cancelled.');
    requestBusy.current = false;
  };
  const cancelAiConfirmation = (): void => {
    confirmationCheck.current = null;
    confirmation.current = null;
    setCheckingAiConfirmation(false);
    setAiConfirmation(null);
  };
  const noteUserEdit = (field: keyof BugDetails): void => {
    fieldVersions.current[field as AiField] = (fieldVersions.current[field as AiField] ?? 0) + 1;
  };
  useEffect(() => {
    setAiStatus(bug?.ai_triaged === 1 ? 'completed' : 'idle');
    setAiAnnouncement('');
    setAiConfirmation(null);
    setCheckingAiConfirmation(false);
    return () => {
      confirmationCheck.current = null;
      confirmation.current = null;
      requests.current.cancel();
      undo.current?.abort();
      requestBusy.current = false;
    };
  }, [bug?.id, settings.currentWorkspaceId]);
  useEffect(() => {
    const cancel = () => { cancelAiConfirmation(); cancelAi(); };
    const stopShutdown = window.bugPocket.onAppShutdownStarted(cancel);
    const stopDeparture = window.bugPocket.onDetailsFlushRequest(cancel);
    return () => { stopShutdown(); stopDeparture(); };
  }, []);
  const triaging = aiStatus === 'loading';
  const aiTriageDisabled = developerReadOnly || triaging || checkingAiConfirmation || !aiConfigurationReady(aiReadiness);

  useEffect(() => {
    const monitor = new AiReadinessMonitor(
      () => window.bugPocket.getAiConfig(),
      () => window.bugPocket.getSettings(),
      setAiReadiness
    );
    readinessMonitor.current = monitor;
    const unsubscribe = window.bugPocket.onSettingsChanged(() => { void monitor.refresh(); });
    void monitor.refresh();
    return () => {
      unsubscribe();
      monitor.dispose();
      if (readinessMonitor.current === monitor) readinessMonitor.current = null;
    };
  }, [settings.aiTriageEnabled, settings.ollamaModelName, settings.currentWorkspaceId]);

  const reviewAiRequest = async (
    refinementNote: string,
    includeFirstScreenshot?: boolean,
    refreshed = false
  ): Promise<void> => {
    const shown = confirmation.current;
    if (currentView.current.developerReadOnly || requestBusy.current || confirmationCheck.current
      || (includeFirstScreenshot !== undefined && !shown)) return;
    const check = Symbol();
    confirmationCheck.current = check;
    setCheckingAiConfirmation(true);

    let reviewedSend: { bug: BugDetails; review: AiConfirmation } | undefined;
    try {
      const monitor = readinessMonitor.current;
      if (!monitor) throw new Error(messages.AI_CONFIG);
      const [target, configuration] = await Promise.all([
        window.bugPocket.getAiTriageTarget(),
        monitor.refresh()
      ]);
      if (confirmationCheck.current !== check) return;
      if (!monitor.isCurrent(configuration)) throw new Error(messages.AI_CONFIG);
      if (!target || !aiConfigurationReady(configuration)) {
        cancelAiConfirmation();
        showToast('Configure a Gemini API key in Settings.', 'error');
        return;
      }
      if (refreshed && bugRef.current && target.workspaceId === currentView.current.settings.currentWorkspaceId) {
        const beforeRefresh = bugRef.current;
        const storedBug = await window.bugPocket.getBug(beforeRefresh.id);
        if (confirmationCheck.current !== check) return;
        if (!monitor.isCurrent(configuration)) throw new Error(messages.AI_CONFIG);
        const latestBug = bugRef.current;
        if (latestBug?.id === beforeRefresh.id && target.workspaceId === currentView.current.settings.currentWorkspaceId) {
          if (!storedBug || storedBug.id !== beforeRefresh.id) {
            cancelAiConfirmation();
            showToast('The report is no longer available. Open another report to use AI Triage.', 'info');
            return;
          }
          if (latestBug.attachments === beforeRefresh.attachments) {
            const updatedBug = { ...latestBug, attachments: storedBug.attachments };
            bugRef.current = updatedBug;
            setBug(updatedBug);
          }
        }
      }
      const { settings: currentSettings, developerReadOnly: readOnly } = currentView.current;
      const currentBug = bugRef.current;
      if (!currentBug || readOnly || target.workspaceId !== currentSettings.currentWorkspaceId) {
        cancelAiConfirmation();
        showToast('The report or your access changed. Confirm the AI request again.', 'info');
        return;
      }

      const currentApplication = currentSettings.applications.find(application => application.id === currentBug.application_id);
      const currentModule = currentSettings.modules.find(module => module.id === currentBug.module_id);
      const payload: AiTriageBugPayload = {
        id: currentBug.id,
        title: getEntryDisplay(currentBug).title,
        note: currentBug.note,
        other_details: currentBug.other_details,
        steps_to_reproduce: currentBug.steps_to_reproduce,
        expected_result: currentBug.expected_result,
        actual_result: currentBug.actual_result,
        application: currentBug.application_name || '',
        application_context: currentApplication?.context_description ?? '',
        module: currentBug.module_name || '',
        module_context: currentModule?.context_description ?? '',
        environment: currentBug.environment,
        device: currentBug.device,
        browser: currentBug.browser,
        user_role: currentBug.user_role,
        entry_type: currentBug.entry_type,
        severity: currentBug.severity,
        status: currentBug.status,
        refinement_note: refinementNote.trim() || undefined
      };
      const attachment = currentBug.attachments[0] ? { ...currentBug.attachments[0] } : null;
      const review: AiConfirmation = {
        target, attachment, payload, refinementNote,
        refreshed: refreshed || includeFirstScreenshot !== undefined,
        version: ++confirmationVersion.current
      };
      const attachmentIdentity = (item: Attachment | null) => item && [item.id, item.content_hash, item.file_extension, item.file_name];
      if (includeFirstScreenshot !== undefined && shown
        && sameAiTriageTarget(shown.target, target)
        && JSON.stringify(shown.payload) === JSON.stringify(payload)
        && JSON.stringify(attachmentIdentity(shown.attachment)) === JSON.stringify(attachmentIdentity(attachment))) {
        reviewedSend = { bug: currentBug, review };
      } else {
        confirmation.current = review;
        setAiConfirmation(review);
      }
    } catch (caught) {
      if (confirmationCheck.current !== check) return;
      cancelAiConfirmation();
      showToast(parseErrorForUI(caught), 'error');
    } finally {
      if (confirmationCheck.current === check) {
        confirmationCheck.current = null;
        setCheckingAiConfirmation(false);
      }
    }

    if (!reviewedSend) return;
    cancelAiConfirmation();
    await sendAiRequest(reviewedSend.bug, reviewedSend.review, includeFirstScreenshot === true);
  };

  const restoreFields = (original: AiOriginal, fields: readonly AiField[], restoreStatus: boolean): void => {
    const current = bugRef.current;
    if (!current || current.id !== bug?.id || currentView.current.developerReadOnly || requestBusy.current) return;
    undo.current?.abort();
    const next = { ...current };
    for (const field of fields) {
      next[field] = original[field];
      noteUserEdit(field);
    }
    if (restoreStatus) {
      next.ai_triaged = original.ai_triaged;
      setAiStatus(original.ai_triaged ? 'completed' : 'idle');
      setShowAiRefinement(false);
      setAiRefinementNote('');
    }
    bugRef.current = next;
    setBug(next);
    markDirty();
  };

  const sendAiRequest = async (currentBug: BugDetails, review: AiConfirmation, includeFirstScreenshot: boolean): Promise<void> => {
    const screenshot = includeFirstScreenshot ? review.attachment : null;
    if (screenshot && !screenshot.content_hash) {
      showToast(`${screenshotLabel(screenshot)} is unavailable. Try sending text only.`, 'error');
      return;
    }
    const refining = Boolean(review.refinementNote.trim());
    const restingStatus = refining ? 'completed' : 'idle';
    const operation = refining ? 'AI refinement' : 'AI triage';
    requestBusy.current = refining ? 'refinement' : 'triage';
    undo.current?.abort();
    const request = requests.current.start();
    const signal = request.controller.signal;
    const versionsAtStart = { ...fieldVersions.current };
    setAiStatus('loading');
    setAiAnnouncement(operation + ' started.');
    try {
      const attachment = screenshot?.content_hash
        ? { id: screenshot.id, contentHash: screenshot.content_hash, fileExtension: screenshot.file_extension }
        : undefined;
      const result = await abortable(window.bugPocket.triageBug(
        attachment ? { ...review.payload, attachment_id: String(attachment.id) } : review.payload,
        request.id,
        attachment ? { target: review.target, attachment } : { target: review.target }
      ), signal);
      if (!requests.current.isCurrent(request)) return;
      if (result.status === 'cancelled') {
        setAiStatus(restingStatus);
        setAiAnnouncement('AI request cancelled.');
        return;
      }
      if (result.status === 'timed_out') {
        setAiStatus(restingStatus);
        setAiAnnouncement(operation + ' timed out.');
        showToast(messages.AI_TIMEOUT, 'error');
        return;
      }
      if (result.status === 'failed' && parseAiErrorCode(result.message) === 'AI_TRIAGE_CONFIRMATION_CHANGED') {
        setAiStatus(restingStatus);
        setAiAnnouncement('Review the updated request before sending.');
        requestBusy.current = false;
        await reviewAiRequest(review.refinementNote, undefined, true);
        return;
      }
      if (result.status !== 'completed') throw new Error(result.message);
      const triageText = result.value.trim();
      if (!triageText) throw new Error('AI triage returned an empty response.');
      const patch = aiPatch(triageText, currentBug);
      const current = bugRef.current;
      if (!current || current.id !== currentBug.id || currentView.current.developerReadOnly) {
        setAiStatus(restingStatus);
        setAiAnnouncement('AI request cancelled.');
        return;
      }
      const merged = mergeAiPatch(currentBug, current, patch, versionsAtStart, fieldVersions.current);
      const changed = AI_FIELDS.filter(field => current[field] !== merged.bug[field]);
      setAiAnnouncement(operation + ' finished.');
      if (!changed.length) {
        setAiStatus(restingStatus);
        showToast('AI made no changes.', 'info');
        return;
      }
      const before = originalFields(current);
      const draft = { ...merged.bug, ai_triaged: 1, ai_original: current.ai_original ?? before };
      bugRef.current = draft;
      setBug(draft);
      markDirty();
      setAiStatus('completed');
      setShowAiRefinement(false);
      setAiRefinementNote('');
      // Undo belongs to this run and this report only. The durable original survives it.
      undo.current = new AbortController();
      showToast(operation + ' complete.', 'success', {
        label: 'Undo', signal: undo.current.signal,
        run: () => restoreFields(before, changed, true)
      });
    } catch (caught) {
      if (!requests.current.isCurrent(request)) return;
      setAiStatus(restingStatus);
      setAiAnnouncement(operation + ' failed.');
      showToast(parseErrorForUI(caught), 'error');
    } finally {
      if (requests.current.isCurrent(request)) requestBusy.current = false;
    }
  };

  return {
    cancelAi,
    restoreOriginal: (original: AiOriginal, noteOnly: boolean) =>
      restoreFields(original, noteOnly ? ['note'] : AI_FIELDS, !noteOnly),
    cancelAiConfirmation,
    confirmAiSend: (includeFirstScreenshot: boolean, displayedVersion = confirmation.current?.version) => {
      const active = confirmation.current;
      if (!active || active.version !== displayedVersion) return Promise.resolve();
      return reviewAiRequest(active.refinementNote, includeFirstScreenshot);
    },
    noteUserEdit,
    aiStatus,
    aiAnnouncement,
    aiConfirmation,
    checkingAiConfirmation,
    aiRefinementNote,
    aiTriageDisabled,
    requestAiConfirmation: (refinementNote = '') => reviewAiRequest(refinementNote),
    setAiRefinementNote,
    setShowAiRefinement,
    showAiRefinement,
    triaging
  };
}
