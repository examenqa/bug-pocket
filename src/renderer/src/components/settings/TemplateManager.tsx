import { friendlyError } from '../../../../shared/userErrors';
import { useToast } from '../shared/ToastContext';
import { ConfirmButton } from '../shared/ConfirmAction';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Save } from 'lucide-react';
import type { ReportTemplate } from '../../../../shared/types';
import { defaultReportTemplates } from '../../../../shared/reportTemplates';

const availableTemplateTokens = [
  '{{title}}',
  '{{note}}',
  '{{steps}}',
  '{{expected}}',
  '{{actual}}',
  '{{application}}',
  '{{module}}',
  '{{environment}}',
  '{{environment_block}}',
  '{{browser}}',
  '{{device}}',
  '{{user_role}}',
  '{{severity}}',
  '{{status}}',
  '{{entry_type}}',
  '{{reported}}',
  '{{attachments}}',
  '{{issue_id}}'
];

export function TemplateManager({
  templates,
  refresh
}: {
  templates: ReportTemplate[];
  refresh: () => Promise<void>;
}) {
  const showToast = useToast();
  const [selectedId, setSelectedId] = useState<number | null>(templates[0]?.id ?? null);
  const selected = useMemo(() => templates.find((template) => template.id === selectedId) ?? templates[0], [templates, selectedId]);
  const [name, setName] = useState(selected?.name ?? '');
  const [templateText, setTemplateText] = useState(selected?.template_text ?? '');
  const selectedTemplateName = selected?.name ?? '';
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setName(selected?.name ?? '');
    setTemplateText(selected?.template_text ?? '');
  }, [selected?.id]);

  const insertToken = (token: string): void => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.focus();
    document.execCommand('insertText', false, token);
  };

  const resetToDefault = (): void => {
    const defaultText = defaultReportTemplates[selectedTemplateName];
    if (!defaultText) return;
    setTemplateText(defaultText);
    window.setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(0, 0);
    }, 0);
  };

  return (
    <div className="panel template-panel">
      <h2 id="settings-templates-heading">Report templates</h2>
      <select aria-label="Report template" value={selected?.id ?? ''} onChange={(event) => setSelectedId(Number(event.target.value))}>
        {templates.map((template) => <option key={template.id} value={template.id}>{template.name}</option>)}
      </select>
      <input aria-label="Template name" value={name} onChange={(event) => setName(event.target.value)} />
      <p className="settings-helper template-token-helper">Select a variable to insert it at the cursor. Older names still work.</p>
      <div className="template-token-toolbar" aria-label="Template variables">
        {availableTemplateTokens.map((token) => (
          <button key={token} type="button" className="template-token-pill" onClick={() => insertToken(token)}>+ {token}</button>
        ))}
      </div>
      <label htmlFor="template-text">Template text</label>
      <textarea id="template-text" ref={textareaRef} value={templateText} onChange={(event) => setTemplateText(event.target.value)} />
      <div className="template-action-row">
        <button className="primary" onClick={async () => {
          try {
            await window.bugPocket.saveTemplate(selected?.id ?? null, name, templateText);
            await refresh();
            showToast('Template saved');
          } catch (error) {
            showToast(friendlyError(error), 'error');
          }
        }}><Save size={16} /> Save Template</button>
        <ConfirmButton onConfirm={resetToDefault} disabled={!defaultReportTemplates[selectedTemplateName]}
          question={`Reset template '${selectedTemplateName}' to its default?`} details="This replaces the text in the editor."
          confirmLabel="Reset template" success="Template reset in the editor">Reset to Default</ConfirmButton>
      </div>
    </div>
  );
}
