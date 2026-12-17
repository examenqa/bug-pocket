import { ListAddForm } from './ListAddForm';
import { useListFeedback } from './useListFeedback';
import { friendlyError, messages } from '../../../../shared/userErrors';
import { ConfirmButton } from '../shared/ConfirmAction';
import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Pencil, Trash2, X } from 'lucide-react';
import type { Application, Module, TaxonomyId } from '../../../../shared/types';
import { getSettingsPreviewItems } from './settingsUtils';
import { resolveTaxonomyId } from '../../utils/taxonomyIds';

export function ModuleManager({
  open,
  onToggle,
  applications,
  modules,
  mutationReady,
  refresh,
  showToast,
  readOnly = false,
  readOnlyMessage = 'This list is read-only.'
}: {
  open: boolean;
  onToggle: () => void;
  applications: Application[];
  modules: Module[];
  mutationReady: boolean;
  refresh: () => Promise<void>;
  showToast: (message: string, variant?: 'success' | 'info' | 'error') => void;
  readOnly?: boolean;
  readOnlyMessage?: string;
}) {
  const feedback = useListFeedback('Module', showToast);
  const [selectedApplicationId, setSelectedApplicationId] = useState<TaxonomyId | null>(applications[0]?.id ?? null);
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const [addContext, setAddContext] = useState('');
  const [editingId, setEditingId] = useState<TaxonomyId | null>(null);
  const [editValue, setEditValue] = useState('');
  const [editContext, setEditContext] = useState('');
  const editContextRef = useRef('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (selectedApplicationId == null && applications[0]) setSelectedApplicationId(applications[0].id);
    if (selectedApplicationId != null && !applications.some((application) => application.id === selectedApplicationId)) {
      setSelectedApplicationId(applications[0]?.id ?? null);
    }
  }, [applications, selectedApplicationId]);

  const groupedModules = applications.map((application) => ({
    application,
    modules: modules.filter((module) => module.application_id === application.id)
  }));
  const unassignedModules = modules.filter((module) => module.application_id == null);
  const previewItems = getSettingsPreviewItems(modules);
  const hiddenCount = Math.max(0, modules.length - previewItems.length);

  const cancelAdd = () => {
    setAdding(false);
    setValue('');
    setAddContext('');
    setSelectedApplicationId(applications[0]?.id ?? null);
    setError('');
  };

  const run = async (action: () => Promise<void>): Promise<void> => {
    setError('');
    try {
      await action();
    } catch (caught) {
      const message = friendlyError(caught);
      if (message === messages.PRESET_IN_USE) showToast(message, 'error');
      setError(message);
    }
  };

  const addModule = async (): Promise<void> => {
    if (readOnly) { setError(readOnlyMessage); return; }
    if (!mutationReady) { setError('Restart Bug Pocket to enable editing and removing settings.'); return; }
    if (!selectedApplicationId) { setError('Choose an application before adding a module.'); return; }
    if (!value.trim()) return;
    const created = await window.bugPocket.addModule(value, selectedApplicationId, addContext);
    await refresh();
    feedback.added(created.id, modules.some(module => module.id === created.id));
    cancelAdd();
  };

  const saveModule = async (module: Module, applicationId = module.application_id): Promise<void> => {
    await window.bugPocket.updateModule(module.id, editValue, applicationId ?? null, editContextRef.current);
    setEditingId(null);
    await refresh();
    feedback.updated();
  };

  const startEdit = (module: Module): void => {
    if (readOnly) { setError(readOnlyMessage); return; }
    if (!mutationReady) { setError('Restart Bug Pocket to enable editing and removing settings.'); return; }
    cancelAdd();
    setEditingId(module.id);
    setEditValue(module.name);
    editContextRef.current = module.context_description ?? '';
    setEditContext(editContextRef.current);
    setError('');
  };

  const updateEditContext = (nextContext: string): void => {
    editContextRef.current = nextContext;
    setEditContext(nextContext);
  };

  const renderModuleRow = (module: Module, applicationId?: TaxonomyId, lastModule = false) => (
    <div className="option-row module-option-row" key={module.id} {...feedback.rowProps(module.id)}>
      {editingId === module.id ? (
        <div className="option-edit-stack">
          <div className="option-edit-row">
            <label className="list-field"><span>Module name *</span>
              <input
                className="option-edit-input" required
                value={editValue}
                onChange={(event) => setEditValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') void run(async () => saveModule(module, applicationId));
                  if (event.key === 'Escape') setEditingId(null);
                }}
              />
            </label>
            <button className="icon-button primary" title="Save module" onClick={() => run(async () => saveModule(module, applicationId))}><Check size={15} /></button>
            <button className="icon-button" title="Cancel edit" onClick={() => setEditingId(null)}><X size={15} /></button>
          </div>
          <label className="context-description-field">
            <span>Context / Business Logic</span>
            <textarea value={editContext} onChange={(event) => updateEditContext(event.target.value)} />
          </label>
          <button className="context-save-button primary" type="button" onClick={() => run(async () => {
            await window.bugPocket.updateModuleContext(module.id, editContextRef.current);
            setEditingId(null);
            await refresh();
            feedback.updated();
          })}>Save Context</button>
        </div>
      ) : (
        <>
          <span className="option-name" title={module.name}>{module.name}</span>
          <div className="row-actions">
            {!readOnly && <button className="icon-button" disabled={!mutationReady} title="Edit module" onClick={() => startEdit(module)}><Pencil size={15} /></button>}
            {!readOnly && <ConfirmButton className="icon-button danger" disabled={!mutationReady || lastModule}
              aria-label={`Remove module '${module.name}'`}
              title={lastModule ? messages.LAST_MODULE : 'Remove module'}
              aria-description={lastModule ? messages.LAST_MODULE : undefined}
              question={`Remove module '${module.name}'?`} confirmLabel="Remove module" success="Module removed"
              onConfirm={async () => { await window.bugPocket.deleteModule(module.id); await refresh(); }}><Trash2 size={15} /></ConfirmButton>}
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className={open ? 'panel settings-option-panel module-settings-panel open' : 'panel settings-option-panel module-settings-panel'}>
      <button className="settings-option-header" aria-expanded={open} onClick={() => { cancelAdd(); onToggle(); }}>
        <span>
          <strong>Modules</strong>
          <em>{modules.length} option{modules.length === 1 ? '' : 's'} nested under applications</em>
        </span>
        {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </button>
      {!open && (
        <div className="settings-option-preview">
          {previewItems.map(module => {
            const app = applications.find(item => item.id === module.application_id);
            const label = `${app?.name ?? 'Unassigned'} › ${module.name}`;
            return <span className="chip settings-preview-chip" key={module.id} title={label}>{label}</span>;
          })}
          {hiddenCount > 0 && <span className="chip settings-preview-chip muted-chip">+{hiddenCount} more</span>}
          {!modules.length && <span className="muted">No modules configured.</span>}
        </div>
      )}
      {open && (
        <div className="settings-option-body">
          {readOnly && <p className="settings-helper">{readOnlyMessage}</p>}
          {!readOnly && (
            <ListAddForm noun="Module" open={adding} disabled={!mutationReady || !applications.length}
              invalid={!value.trim() || selectedApplicationId == null}
              onOpen={() => { setEditingId(null); setError(''); setAdding(true); }}
              onCancel={cancelAdd} onSave={() => run(addModule)}>
              <label className="list-field"><span>Application *</span>
                <select value={selectedApplicationId ?? ''} onChange={(event) => setSelectedApplicationId(resolveTaxonomyId(event.target.value, applications))}>
                  {applications.map((application) => <option key={application.id} value={application.id}>{application.name}</option>)}
                </select>
              </label>
              <label className="list-field"><span>Module name *</span>
                <input autoFocus required value={value} onChange={(event) => setValue(event.target.value)} />
              </label>
              <label className="context-description-field add-context-field module-add-context-field">
                <span>Module Description</span>
                <textarea value={addContext} onChange={(event) => setAddContext(event.target.value)} />
              </label>
            </ListAddForm>
          )}
          {!applications.length && <p className="muted">Add an application first to create modules.</p>}
          <div className="module-group-list">
            {groupedModules.map(({ application, modules: applicationModules }) => (
              <section className="module-group" key={application.id}>
                <h3>{application.name}</h3>
                <div className="option-list">
                  {applicationModules.map((module) => renderModuleRow(module, application.id, applicationModules.length === 1))}
                  {!applicationModules.length && <p className="muted">No modules for this application yet.</p>}
                </div>
              </section>
            ))}
            {unassignedModules.length > 0 && (
              <section className="module-group">
                <h3>Unassigned modules</h3>
                <p className="muted module-group-note">Older modules without an application. Edit one to keep it here, or recreate it under an application.</p>
                <div className="option-list">
                  {unassignedModules.map((module) => renderModuleRow(module))}
                </div>
              </section>
            )}
          </div>
        </div>
      )}
      {error && <p className="settings-error">{error}</p>}
    </div>
  );
}
