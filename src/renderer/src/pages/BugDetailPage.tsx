import { friendlyError } from '../../../shared/userErrors';
import { screenshotLabel } from '../../../shared/attachmentNames';
import { ConfirmButton } from '../components/shared/ConfirmAction';
import { ModalDialog } from '../components/shared/ModalDialog';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Camera, Check, Copy, ChevronLeft, ChevronRight, Clipboard, Download, Gauge, Save, Trash2, X } from 'lucide-react';
import type { AttachmentDownloadResult, BugDetails, CaptureStatus, SettingsData, TaxonomyId } from '../../../shared/types';
import { Badge } from '../components/shared/Badge';
import { PillDropdown } from '../components/shared/PillDropdown';
import { useScreenshotActions } from '../hooks/useScreenshotActions';
import { ToastDestination, useToast } from '../components/shared/ToastContext';
import { OptionSelect, ReferenceSelect } from '../components/shared/OptionSelect';
import { ScreenshotAnnotator } from '../components/ScreenshotAnnotator';
import { formatDate, generateReport, openTrackerIssue, IssuePlatformLink } from '../services/reports';
import {
  getEntryDisplay,
  severityPillClass,
  statusPillClass,
  statusOptionsForEntryType,
  getWorkflowStatusOptions
} from '../utils/display';
import { defaultModuleId, getModulesForApplication } from '../utils/filters';
import { resolveTaxonomyId } from '../utils/taxonomyIds';
import { formatStepsAsNumberedList } from '../utils/formatSteps';
import { buildBugUpdateInput } from '../utils/bugUpdate';
import { useAutoSave } from '../hooks/useAutoSave';
import { useAiTriage } from '../hooks/useAiTriage';
import { useAttachmentSpotlight } from '../hooks/useAttachmentSpotlight';
import { SupportModal } from '../components/shared/SupportModal';
import { AiSendConfirmationModal } from '../components/shared/AiSendConfirmationModal';
import { AiRequestProgress } from '../components/shared/AiRequestProgress';


export function BugDetailsView({
  bugId,
  settings,
  onBack
}: {
  bugId: number;
  settings: SettingsData;
  onBack: () => void;
}) {
  const [bug, setBug] = useState<BugDetails | null>(null);
  const [copied, setCopied] = useState('');
  const [backRequested, setBackRequested] = useState(false);
  const cancelBack = useRef<HTMLButtonElement>(null);
  const [idCopied, setIdCopied] = useState(false);
  const copyTimer = useRef<number>();
  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  const [isAiReportOpen, setIsAiReportOpen] = useState(false);
  const confirmationOpener = useRef<HTMLButtonElement | null>(null);
  const [lastEditedField, setLastEditedField] = useState<keyof BugDetails | null>(null);
  const showDetailsToast = useToast();
  const imageActions = useScreenshotActions();
  const targetFor = (attachmentId: number) => ({ attachmentId, workspaceId: settings.currentWorkspaceId ?? null });
  const saveBugCallback = useCallback((bugToSave: BugDetails) => window.bugPocket.updateBug(bugToSave.id, buildBugUpdateInput(bugToSave)) as Promise<BugDetails>, []);
  const {
    flushSync,
    hasUnsavedChanges,
    isSaving,
    bugRef,
    saveState,
    setSaveState,
    markDirty,
    resetSavedBaseline
  } = useAutoSave({ bug, setBug, saveCallback: saveBugCallback, showToast: showDetailsToast, pauseAutoSave: backRequested });

  const developerReadOnly = !settings.currentWorkspaceCanWrite;
  const {
    attachmentPreviews,
    closeSpotlight,
    currentSpotlightAttachment,
    currentSpotlightPreview,
    openAttachmentSpotlight,
    saveSpotlightAnnotation,
    selectSpotlightVersion,
    showSpotlightIndex,
    spotlight
  } = useAttachmentSpotlight({ bugId, bug, setBug });
  const {
    cancelAi,
    restoreOriginal,
    cancelAiConfirmation,
    confirmAiSend,
    noteUserEdit,
    aiStatus,
    aiAnnouncement,
    aiConfirmation,
    checkingAiConfirmation,
    aiRefinementNote,
    aiTriageDisabled,
    setAiRefinementNote,
    setShowAiRefinement,
    showAiRefinement,
    requestAiConfirmation,
    triaging
  } = useAiTriage({
    bug,
    bugRef,
    settings,
    developerReadOnly,
    setBug,
    markDirty,
    showToast: showDetailsToast
  });

  // Wait for already-started writes. Only edits still pending can be discarded.
  useEffect(() => {
    if (backRequested && !hasUnsavedChanges && !isSaving) onBack();
  }, [backRequested, hasUnsavedChanges, isSaving, onBack]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.key !== 'ArrowLeft' || !event.altKey ||
          event.ctrlKey || event.shiftKey || event.metaKey) return;
      event.preventDefault();
      if (!event.repeat && !document.querySelector('dialog:modal')) setBackRequested(true);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const unsubscribeScreenshot = window.bugPocket.onScreenshotCaptured(() => {
      window.bugPocket.getBug(bugId).then((loadedBug) => {
        if (cancelled) return;
        if (!loadedBug) return;
        setBug(current => {
          if (!current || current.id !== loadedBug.id) return current;
          const merged = { ...current, attachments: loadedBug.attachments };
          bugRef.current = merged;
          return merged;
        });
      });
    });
    window.bugPocket.getBug(bugId).then((loadedBug) => {
      if (cancelled) return;
      setBug(loadedBug);
      bugRef.current = loadedBug;
      resetSavedBaseline(loadedBug);
    });
    return () => {
      cancelled = true;
      unsubscribeScreenshot();
    };
  }, [bugId, resetSavedBaseline]);

  const updateField = (key: keyof BugDetails, value: string | number | boolean | null, options: { trackStatus?: boolean; autoSave?: boolean } = {}): void => {
    if (developerReadOnly) return;
    if (bugRef.current?.[key] !== value) noteUserEdit(key);
    setBug((current) => {
      if (!current || current[key] === value) return current;
      const nextBug = { ...current, [key]: value };
      bugRef.current = nextBug;
      if (options.autoSave === false) {
        setSaveState('dirty');
        if (options.trackStatus !== false) setLastEditedField(key);
      } else {
        markDirty();
        if (options.trackStatus !== false) setLastEditedField(key);
      }
      return nextBug;
    });
  };

  if (!bug) return <section className="details-route-view page">Loading...</section>;

  const openAiConfirmation = (button: HTMLButtonElement, correction?: string): void => {
    if (aiTriageDisabled) return;
    confirmationOpener.current = button;
    void requestAiConfirmation(correction);
  };

  const entryDisplay = getEntryDisplay(bug);
  const detailTitleValue = entryDisplay.isDerived ? entryDisplay.title : bug.title;
  const reportBug = { ...bug, title: entryDisplay.title };

  const save = async (): Promise<void> => {
    if (developerReadOnly) return;
    try { await flushSync(); showDetailsToast('Details saved successfully.'); } catch { /* Save owner reports the failure. */ }
  };
  const spotlightTarget = spotlight && bug.attachments[spotlight.index] ? targetFor(bug.attachments[spotlight.index].id) : undefined;
  const spotlightName = currentSpotlightAttachment && spotlight
    ? screenshotLabel(currentSpotlightAttachment, spotlight.index + 1) : 'Attachment preview';
  const original = bug.ai_original;
  const previouslyTriaged = original?.ai_triaged === 1;
  const restoreLabel = previouslyTriaged ? 'Restore saved note' : 'Restore original';
  const copyOriginal = async (): Promise<void> => {
    if (!original) return;
    try {
      await window.bugPocket.copyText(original.note);
      showDetailsToast(previouslyTriaged ? 'Saved note copied.' : 'Original note copied.');
    } catch {
      showDetailsToast('Could not copy the note. Try again.', 'error');
    }
  };
  const reportId = bug.issue_key || `BUG-${bug.id}`;
  const copyId = async (): Promise<void> => {
    try {
      await window.bugPocket.copyText(reportId);
      window.clearTimeout(copyTimer.current);
      setIdCopied(true);
      copyTimer.current = window.setTimeout(() => setIdCopied(false), 1500);
    } catch {
      showDetailsToast('Could not copy the report ID.', 'error');
    }
  };
  const saveAndLeave = async (): Promise<void> => {
    try { await flushSync(); }
    catch { setBackRequested(false); } // Keep the draft visible with the save error.
  };
  const fieldSaveStatus = (key: keyof BugDetails): React.ReactNode => {
    if (lastEditedField !== key || (saveState !== 'saving' && saveState !== 'saved')) return null;
    return (
      <span className={`field-save-status ${saveState}`} aria-live="polite">
        {saveState === 'saving' ? 'Saving...' : 'Saved'}
      </span>
    );
  };

  const report = (templateName: string): string => generateReport(reportBug, settings.reportTemplates.find((template) => template.name === templateName));
  const copy = async (name: string): Promise<void> => {
    await window.bugPocket.copyText(report(name));
    setCopied(name);
    setTimeout(() => setCopied(''), 1200);
  };
  const copyImage = async (): Promise<void> => {
    try {
      await window.bugPocket.copyReportImage(bug.id, settings.currentWorkspaceId);
      showDetailsToast('Image copied.');
    } catch (error) {
      showDetailsToast(friendlyError(error), 'error');
    }
  };
  const openIssuePlatform = async (platform: IssuePlatformLink): Promise<void> => {
    try {
      const template = settings.reportTemplates.find(item => item.name === `${platform} Format`);
      await openTrackerIssue(platform, reportBug, template, {
        jiraWorkspaceUrl: settings.jiraWorkspaceUrl,
        workspaceId: settings.currentWorkspaceId,
        showToast: showDetailsToast
      }, window.bugPocket);
    } catch (error) { showDetailsToast(friendlyError(error), 'error'); }
  };
  const openTicketUrl = async (): Promise<void> => {
    const url = bug.issue_url.trim();
    if (!url) return;
    await window.bugPocket.openExternalUrl(url);
  };
  const addScreenshot = async (): Promise<void> => {
    if (developerReadOnly) return;
    await window.bugPocket.startScreenshotCapture(bug.id);
  };
  const removeAttachment = async (attachmentId: number): Promise<void> => {
    if (developerReadOnly) return;
    await window.bugPocket.deleteAttachment(attachmentId);
    const updated = await window.bugPocket.getBug(bug.id);
    if (updated) {
      setBug(current => {
        if (!current || current.id !== updated.id) return current;
        const merged = { ...current, attachments: updated.attachments };
        bugRef.current = merged;
        return merged;
      });
    }
    closeSpotlight();
  };
  const downloadAttachment = async (attachmentId: number): Promise<void> => { await window.bugPocket.downloadAttachment(attachmentId) as AttachmentDownloadResult; };
  const deleteReport = async (): Promise<void> => {
    if (developerReadOnly) return;
    try { await flushSync(); } catch { return; } // Autosave reports failures.
    await window.bugPocket.deleteBug(bug.id);
    resetSavedBaseline(null);
    onBack();
  };
  const convertScenarioToBug = async (): Promise<void> => {
    if (developerReadOnly) return;
    const convertedBug: BugDetails = { ...bug, entry_type: 'Bug', title: detailTitleValue, status: 'Draft', severity: bug.severity || 'Medium' };
    const updated = await window.bugPocket.updateBug(bug.id, buildBugUpdateInput(convertedBug));
    setBug(updated);
    bugRef.current = updated;
    resetSavedBaseline(updated);
  };

  const statusOptions = statusOptionsForEntryType(bug.entry_type, settings);
  const workflowStatusOptions = getWorkflowStatusOptions(statusOptions, bug.status);
  const updateStatus = (status: string): void => {
    updateField('status', status as CaptureStatus);
    updateField('reported', status === 'Reported' ? 1 : 0, { trackStatus: false });
  };
  const detailModuleOptions = getModulesForApplication(settings, bug.application_id, bug.module_id);
  const changeApplication = (applicationId: TaxonomyId | null): void => {
    updateField('application_id', applicationId);
    updateField('module_id', defaultModuleId(settings.modules, applicationId), { trackStatus: false });
  };

  return (
    <section className="details-route-view page details">
      {backRequested && hasUnsavedChanges && (
        <ModalDialog className="backup-restore-dialog leave-report-dialog" aria-labelledby="leave-report-title"
          initialFocus={cancelBack} onDismiss={() => setBackRequested(false)}>
          <h2 id="leave-report-title">Save changes to {reportId}?</h2>
          <p>{isSaving ? 'Saving changes…' : 'Discarding will lose your unsaved changes.'}</p>
          <div className="confirm-actions">
            <button type="button" ref={cancelBack} onClick={() => setBackRequested(false)}>Cancel</button>
            <button type="button" className="danger" disabled={isSaving} onClick={() => {
              resetSavedBaseline(null);
              showDetailsToast('Unsaved changes discarded.', 'info');
            }}>Discard</button>
            <button type="button" className="primary" disabled={isSaving} onClick={() => void saveAndLeave()}>Save</button>
          </div>
        </ModalDialog>
      )}
      <header className="page-header report-header">
        <div className="report-navigation">
          <button type="button" className="back-to-dashboard" onClick={() => setBackRequested(true)}
            title="Back to dashboard (Alt+Left)" aria-keyshortcuts="Alt+ArrowLeft">
            <ArrowLeft size={17} aria-hidden="true" /> Back to dashboard
          </button>
          <button type="button" className="issue-key detail-issue-key" title="Copy ID" aria-label={`Copy ID ${reportId}`}
            onClick={() => void copyId()}>
            {reportId}
            {idCopied ? <Check size={15} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
            <span role="status" aria-live="polite">{idCopied ? 'Copied' : ''}</span>
          </button>
        </div>
        <div className="report-heading">
          <h1>{entryDisplay.title}</h1>
          {entryDisplay.preview && <p className="detail-title-preview">{entryDisplay.preview}</p>}
          <p>{bug.entry_type || 'Bug'} / {bug.environment || 'No environment'} / {bug.user_role || 'No role'} / {bug.device || 'No device'} / {bug.browser || 'No browser'} / Created {formatDate(bug.created_at)} / Updated {formatDate(bug.updated_at)}</p>
        </div>
        <div className="header-actions">
          {developerReadOnly && <span className="read-only-access-badge">Read-only access</span>}
          {!developerReadOnly && bug.entry_type === 'Scenario' && <button onClick={convertScenarioToBug}>Convert to Bug</button>}
          {!developerReadOnly && (
            <ConfirmButton className="danger delete-report-button" question={`Delete report '${reportId}'?`}
              confirmLabel="Delete report" onConfirm={deleteReport}><Trash2 size={16} strokeWidth={2.5} /> Delete Report</ConfirmButton>
          )}
          {!developerReadOnly && <button className="primary save-detail-button" onClick={save}><Save size={17} strokeWidth={2.5} /> Save Details</button>}
        </div>
      </header>
      <div className="detail-workflow" aria-label="Report workflow">
        <div className="workflow-steps workflow-steps-branch">
          {workflowStatusOptions.filter((status) => status.value === 'Draft').map((status) => (
            <button
              className={['workflow-step', 'workflow-step-button', bug.status !== 'Draft' ? 'complete' : '', status.value === bug.status ? 'active' : ''].filter(Boolean).join(' ')}
              key={`${status.type}-${status.value}`}
              onClick={() => updateStatus(status.value)}
              type="button"
              disabled={developerReadOnly}
            >
              {status.value}
            </button>
          ))}
          <div className="workflow-branch-endpoints" aria-label="Workflow endpoints">
            {workflowStatusOptions.filter((status) => status.value === 'Reported' || status.value === 'Discarded').map((status) => (
              <button
                className={['workflow-step', 'workflow-step-button', 'workflow-endpoint', status.value === bug.status ? 'active' : ''].filter(Boolean).join(' ')}
                key={`${status.type}-${status.value}`}
                onClick={() => updateStatus(status.value)}
                type="button"
                disabled={developerReadOnly}
              >
                {status.value}
              </button>
            ))}
          </div>
        </div>
        <div className="workflow-pill-controls"><div className="field-with-status pill-field-status">
            <PillDropdown label="Severity" value={bug.severity} options={settings.severities.map((severity) => ({ value: severity.value, label: severity.value }))} colorClass={severityPillClass(bug.severity)} disabled={developerReadOnly} onChange={(value) => updateField('severity', value)} />
            {fieldSaveStatus('severity')}
          </div>
          <div className="field-with-status pill-field-status">
            <PillDropdown label="Status" value={bug.status} options={statusOptions.map((status) => ({ value: status.value, label: status.value }))} colorClass={statusPillClass(bug.status)} disabled={developerReadOnly} onChange={updateStatus} />
            {fieldSaveStatus('status')}
          </div>
          <div className="issue-ticket-control">
            <span>Issue</span>
            <button className="open-ticket-button" disabled={!bug.issue_url.trim()} onClick={() => void openTicketUrl()} title={bug.issue_url.trim() ? `Open ${bug.issue_url}` : 'Add an Issue URL to enable this ticket link'} type="button">
              {bug.issue_id.trim() || 'Open Ticket'}
            </button>
          </div>
        </div>
      </div>
      <div className="detail-grid">
        <fieldset className="panel form-panel detail-narrative-panel read-only-fieldset" disabled={developerReadOnly} aria-label="Bug details">
          {triaging && <div className="ai-progress-track" role="progressbar" aria-label="AI triage in progress" />}
          <label className="field-with-status">Title<input className="ai-draft-field" readOnly={triaging} value={detailTitleValue} onChange={(event) => updateField('title', event.target.value)} placeholder={entryDisplay.title} />{fieldSaveStatus('title')}</label>
          <div className="detail-config-grid">
            <div className="field-with-status">
              <OptionSelect label="Entry Type" value={bug.entry_type || 'Bug'} options={settings.entryTypes} onChange={(value) => { updateField('entry_type', value); updateField('status', 'Draft', { trackStatus: false }); }} />
              {fieldSaveStatus('entry_type')}
            </div>
            <label className="field-with-status">Application<select value={bug.application_id ?? ''} onChange={(event) => changeApplication(resolveTaxonomyId(event.target.value, settings.applications))}>{settings.applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}</select>{fieldSaveStatus('application_id')}</label>
            <label className="field-with-status">Module<select value={bug.module_id ?? ''} onChange={(event) => updateField('module_id', resolveTaxonomyId(event.target.value, detailModuleOptions))}><option value="">No module</option>{detailModuleOptions.map((module) => <option key={module.id} value={module.id}>{module.name}</option>)}</select>{fieldSaveStatus('module_id')}</label>
            <div className="field-with-status"><ReferenceSelect label="Environment" value={bug.environment_id} options={settings.environments} onChange={(value) => updateField('environment_id', value)} />{fieldSaveStatus('environment_id')}</div>
            <div className="field-with-status"><ReferenceSelect label="Device" value={bug.device_id} options={settings.devices} onChange={(value) => updateField('device_id', value)} />{fieldSaveStatus('device_id')}</div>
            <div className="field-with-status"><ReferenceSelect label="Browser" value={bug.browser_id} options={settings.browsers} onChange={(value) => updateField('browser_id', value)} />{fieldSaveStatus('browser_id')}</div>
            <div className="field-with-status"><ReferenceSelect label="User Role" value={bug.user_role_id} options={settings.userRoles} onChange={(value) => updateField('user_role_id', value)} />{fieldSaveStatus('user_role_id')}</div>
          </div>
          <label className="field-with-status">Bug Note<textarea className="ai-draft-field" readOnly={triaging} value={bug.note} onChange={(event) => updateField('note', event.target.value)} />{fieldSaveStatus('note')}</label>
          {original && (
            <details className="ai-original" key={bug.id}>
              <summary>{previouslyTriaged ? 'Before the latest AI change' : 'Original note (before AI)'}</summary>
              {previouslyTriaged && <div className="muted">This report was triaged before Bug Pocket kept originals.</div>}
              <time dateTime={original.captured_at}>{formatDate(original.captured_at)}</time>
              <p>{original.note}</p>
              <div className="ai-original-actions">
                <button type="button" onClick={() => void copyOriginal()}><Copy size={15} /> Copy</button>
                {!developerReadOnly && <ConfirmButton disabled={triaging}
                  question={previouslyTriaged ? 'Restore the saved Bug Note?' : 'Restore the original Bug Note?'}
                  details="This replaces only the current Bug Note." confirmLabel={restoreLabel}
                  success={previouslyTriaged ? 'Saved note restored.' : 'Original note restored.'}
                  onConfirm={() => restoreOriginal(original, true)}>{restoreLabel}</ConfirmButton>}
              </div>
            </details>
          )}
          <label className="field-with-status">Steps to Reproduce<textarea className="ai-draft-field" readOnly={triaging} value={bug.steps_to_reproduce} onChange={(event) => updateField('steps_to_reproduce', event.target.value)} onBlur={(event) => { if (triaging) return; const formatted = formatStepsAsNumberedList(event.target.value); if (formatted && formatted !== event.target.value) updateField('steps_to_reproduce', formatted); }} placeholder="Add steps to reproduce." />{fieldSaveStatus('steps_to_reproduce')}</label>
          <label className="field-with-status">Expected Result<textarea className="ai-draft-field" readOnly={triaging} value={bug.expected_result} onChange={(event) => updateField('expected_result', event.target.value)} placeholder="Add the expected behavior." />{fieldSaveStatus('expected_result')}</label>
          <label className="field-with-status">Actual Result<textarea className="ai-draft-field" readOnly={triaging} value={bug.actual_result} onChange={(event) => updateField('actual_result', event.target.value)} placeholder="Defaults to the bug note if blank." />{fieldSaveStatus('actual_result')}</label>
          <label className="field-with-status">Other Details<textarea value={bug.other_details} onChange={(event) => updateField('other_details', event.target.value)} />{fieldSaveStatus('other_details')}</label>
        </fieldset>
        <aside className="panel detail-routing-panel">
          <div className="detail-sidebar-section attachments-section">
            <div className="panel-heading">
              <h2>Attachments</h2>
              {!developerReadOnly && <button onClick={addScreenshot}><Camera size={16} /> Add Screenshot</button>}
            </div>
            <div className="screenshots">
              {bug.attachments.map((attachment, index) => {
                const name = screenshotLabel(attachment, index + 1);
                return <figure key={attachment.id}>
                  {attachmentPreviews[attachment.id] ? (
                    <button {...imageActions.bind(() => targetFor(attachment.id))} className="screenshot-preview-button" type="button" onClick={() => void openAttachmentSpotlight(index)} aria-label={`Open ${name} preview`}>
                      <img src={attachmentPreviews[attachment.id]} alt={name} />
                    </button>
                  ) : (
                    <div className="screenshot-placeholder">Preview loading...</div>
                  )}
                  <figcaption>
                    <span>{name}</span>
                    <span className="attachment-actions">
                      <button className="icon-button" title="Download screenshot" onClick={() => void downloadAttachment(attachment.id)}><Download size={15} /></button>
                      {!developerReadOnly && <ConfirmButton className="icon-button danger" title="Remove attachment"
                        question={`Remove Screenshot ${index + 1} from ${reportId}?`}
                        confirmLabel="Remove screenshot" success="Screenshot removed" onConfirm={() => removeAttachment(attachment.id)}>
                        <Trash2 size={15} /></ConfirmButton>}
                    </span>
                  </figcaption>
                </figure>;
              })}
              {!bug.attachments.length && <p className="muted">No screenshots attached.</p>}
            </div>
          </div>
          <fieldset className="detail-sidebar-section external-tracking read-only-fieldset" disabled={developerReadOnly} aria-label="External tracking">
            <h2>External Tracking</h2>
            <div className="field-with-status"><OptionSelect label="Issue Platform" value={bug.issue_platform} options={settings.issuePlatforms} onChange={(value) => updateField('issue_platform', value)} />{fieldSaveStatus('issue_platform')}</div>
            <div className="two-col tracking-id-url">
              <label className="field-with-status">Issue ID<input value={bug.issue_id} onChange={(event) => updateField('issue_id', event.target.value)} />{fieldSaveStatus('issue_id')}</label>
              <label className="field-with-status">Issue URL<input value={bug.issue_url} onChange={(event) => updateField('issue_url', event.target.value)} />{fieldSaveStatus('issue_url')}</label>
            </div>
            <label className="field-with-status">Tags<input value={bug.tags} onChange={(event) => updateField('tags', event.target.value)} placeholder="login, regression, visual" />{fieldSaveStatus('tags')}</label>
          </fieldset>
          <div className="detail-sidebar-section report-actions-section">
            <h2>Generated report preview</h2>
            <textarea className="report-preview" readOnly value={generateReport(reportBug, settings.reportTemplates.find((template) => template.name === 'Full Bug Report'))} />
            <button type="button" onClick={() => setIsAiReportOpen(true)}>Report inappropriate AI output</button>
            <div className="copy-grid">
              {!developerReadOnly && (
                <div className="ai-triage-panel">
                  <span className="ai-request-announcement" role="status" aria-live="polite" aria-atomic="true">{aiAnnouncement}</span>
                  {triaging ? <AiRequestProgress onCancel={cancelAi} /> : aiStatus !== 'completed' ? (
                    <button className="ai-triage-button" disabled={aiTriageDisabled} onClick={event => openAiConfirmation(event.currentTarget)}>
                      <Gauge size={16} /> AI Triage
                    </button>
                  ) : (
                    <>
                      <button className="ai-triage-button secondary" disabled={aiTriageDisabled} onClick={() => setShowAiRefinement((visible) => !visible)}>
                        <Gauge size={16} /> Refine AI Draft
                      </button>
                      {showAiRefinement && (
                        <div className="ai-refinement-box">
                          <textarea aria-label="Correction for AI refinement" value={aiRefinementNote} onChange={(event) => setAiRefinementNote(event.target.value)} placeholder="E.g., Make the title more concise, or add step 4..." />
                          <button disabled={aiTriageDisabled || !aiRefinementNote.trim()} onClick={event => openAiConfirmation(event.currentTarget, aiRefinementNote)}>Submit Correction</button>
                        </div>
                      )}
                    </>
                  )}
                  {original && <ConfirmButton className="ai-revert" disabled={triaging}
                    question="Revert AI changes?" confirmLabel="Revert AI changes"
                    details={previouslyTriaged
                      ? 'This restores the saved title, Bug Note, steps, expected result and actual result. These values may already include AI edits. Later edits to these fields will be lost.'
                      : 'This replaces the title, Bug Note, steps, expected result and actual result with their values before the first AI edit. Later edits to these fields will be lost.'}
                    success={previouslyTriaged ? 'Saved report fields restored.' : 'Original report fields restored.'}
                    onConfirm={() => restoreOriginal(original, false)}>Revert AI changes</ConfirmButton>}
                </div>
              )}
              <button type="button" onClick={() => void copy('Full Bug Report')}>{copied === 'Full Bug Report' ? <Check size={16} /> : <Clipboard size={16} />} Copy report</button>
              <button type="button" onClick={() => void copyImage()} disabled={!bug.attachments.length}>Copy image</button>
              {['Quick Report', 'Linear Format', 'Jira Format'].map((name) => (
                <button key={name} onClick={() => copy(name)}>{copied === name ? <Check size={16} /> : <Clipboard size={16} />} Copy {name}</button>
              ))}
              <button onClick={() => openIssuePlatform('Linear')}><ChevronRight size={16} /> Open Linear</button>
              <button onClick={() => openIssuePlatform('Jira')}><ChevronRight size={16} /> Open Jira</button>
            </div>
          </div>
        </aside>
      </div>
      {aiConfirmation && (
        <AiSendConfirmationModal
          key={aiConfirmation.version}
          opener={confirmationOpener.current}
          target={aiConfirmation.target}
          firstScreenshot={aiConfirmation.attachment ? {
            preview: attachmentPreviews[aiConfirmation.attachment.id],
            imageProps: { tabIndex: 0, ...imageActions.bind(() => targetFor(aiConfirmation.attachment!.id)) }
          } : null}
          toastSlot={<ToastDestination />}
          refining={Boolean(aiConfirmation.refinementNote.trim())}
          refreshed={aiConfirmation.refreshed}
          checking={checkingAiConfirmation}
          onCancel={cancelAiConfirmation}
          onSend={(includeFirstScreenshot) => void confirmAiSend(includeFirstScreenshot, aiConfirmation.version)}
        />
      )}
      <SupportModal
        mode="ai_output"
        open={isAiReportOpen}
        onClose={() => setIsAiReportOpen(false)}
        textSelections={isAiReportOpen ? [
          { id: 'report', label: 'Current generated report preview', text: generateReport(reportBug, settings.reportTemplates.find((template) => template.name === 'Full Bug Report')) },
          { id: 'title', label: 'Current title', text: detailTitleValue },
          { id: 'note', label: 'Current bug note', text: bug.note },
          { id: 'steps', label: 'Current steps to reproduce', text: bug.steps_to_reproduce },
          { id: 'expected', label: 'Current expected result', text: bug.expected_result },
          { id: 'actual', label: 'Current actual result', text: bug.actual_result }
        ] : undefined}
      />
      {spotlight && (
        <ModalDialog className="spotlight-panel" aria-label="Screenshot preview" onDismiss={() => closeSpotlight()} dismissOnBackdrop>
            <header className="spotlight-header">
              <div>
                <h2>{spotlight.bugTitle}</h2>
                <p>{spotlightName} ({spotlight.index + 1} of {spotlight.attachments.length})</p>
              </div>
              <button className="icon-button" aria-label="Close preview" onClick={() => closeSpotlight()}><X size={18} /></button>
            </header>
            <div className="spotlight-stage">
              {spotlight.loading && <div className="spotlight-message">Loading preview...</div>}
              {!spotlight.loading && spotlight.error && <div className="spotlight-message">{spotlight.error}</div>}
              {!spotlight.loading && currentSpotlightPreview && currentSpotlightAttachment && (developerReadOnly ? (
                <img tabIndex={0} {...imageActions.bind(() => targetFor(currentSpotlightAttachment.id))} className="spotlight-readonly-image" src={currentSpotlightPreview} alt={spotlightName} />
              ) : (
                <ScreenshotAnnotator
                  key={currentSpotlightAttachment.id}
                  reportTarget={spotlightTarget}
                  activeAttachmentId={currentSpotlightAttachment.id}
                  imageDataUrl={currentSpotlightPreview}
                  fileName={spotlightName}
                  versionHistory={spotlight.lineage}
                  versionPreviews={spotlight.lineagePreviews}
                  onSelectVersion={(attachment) => void selectSpotlightVersion(attachment)}
                  onSave={saveSpotlightAnnotation}
                />
              ))}
            </div>
            {spotlight.attachments.length > 1 && (
              <div className="spotlight-controls">
                <button disabled={spotlight.index === 0} onClick={() => showSpotlightIndex(spotlight.index - 1)}><ChevronLeft size={16} /> Previous</button>
                <button disabled={spotlight.index === spotlight.attachments.length - 1} onClick={() => showSpotlightIndex(spotlight.index + 1)}>Next <ChevronRight size={16} /></button>
              </div>
            )}
            <ToastDestination />
        </ModalDialog>
      )}
    </section>
  );
}
