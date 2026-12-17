import { screenshotLabel } from '../../../shared/attachmentNames';
import React, { act, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { useAiTriage } from './useAiTriage';
import { AiSendConfirmationModal } from '../components/shared/AiSendConfirmationModal';
import { ToastProvider } from '../components/shared/ToastContext';
import { ModalDialog } from '../components/shared/ModalDialog';
import { AiSettings } from '../components/settings/AiSettings';
import { verifyConfirmationFocus } from '../pages/bugDetailAi.renderer-test';
import type { AiByokConfig, AiConfigSaveInput, AiTriageApproval, AiTriageTarget, Attachment, BugDetails, SettingsData } from '../../../shared/types';
import type { AiRequestResult } from '../../../shared/aiRequest';
import { getAiErrorMessage } from '../../../shared/aiError';
declare global { interface Window { aiLifecycleResult?: { passed:string[];error?:string }; } }
(globalThis as unknown as {IS_REACT_ACT_ENVIRONMENT:boolean}).IS_REACT_ACT_ENVIRONMENT=true;
const passed:string[]=[];
function equal(a:unknown,b:unknown,message:string){if(JSON.stringify(a)!==JSON.stringify(b))throw new Error(message+JSON.stringify({a,b}));}
function deferred<T>(){let resolve!:(v:T)=>void;const promise=new Promise<T>(yes=>{resolve=yes;});return {promise,resolve};}
const target: AiTriageTarget = { provider: 'Gemini', endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'test-model', fallbackModels: [], workspaceId: 'A' };
const screenshot = { id: 41, bug_id: 1, source_type: 'snip', created_at: '2020-12-13T12:25:08', content_hash: 'a'.repeat(64), file_extension: 'png', file_name: 'a'.repeat(64) + '.png' } as Attachment;
const preview = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jF5kAAAAASUVORK5CYII=';
const initial={id:1,title:'original',note:'tester note',steps_to_reproduce:'old steps',expected_result:'expected',actual_result:'actual',severity:'Medium',status:'Draft',attachments:[]} as unknown as BugDetails;
const settings={applications:[],modules:[],currentWorkspaceId:'A',aiTriageEnabled:false,ollamaModelName:'qwen3-vl:8b'} as unknown as SettingsData;
let shutdown:(()=>void)|undefined;
let api!:ReturnType<typeof useAiTriage>, current:BugDetails|null=initial, setReport!:React.Dispatch<React.SetStateAction<BugDetails|null>>;
let ref!:React.MutableRefObject<BugDetails|null>,toasts:string[]=[],dirty=0,cancelled:string[]=[],pending:Array<ReturnType<typeof deferred<AiRequestResult<string>>>>=[];
let requests: Array<{ payload: Record<string, unknown>; approval: AiTriageApproval }> = [];
let currentTarget: AiTriageTarget = target;
window.bugPocket={onSettingsChanged:()=>()=>{},getSettings:async()=>settings,onAppShutdownStarted:(callback:()=>void)=>{shutdown=callback;return ()=>{shutdown=undefined;};},onDetailsFlushRequest:()=>()=>{},getAiConfig:async()=>({hasApiKey:true}),getAiTriageTarget:async()=>currentTarget,cancelAiRequest:async(id:string)=>{cancelled.push(id);},triageBug:async(payload: Record<string, unknown>, _requestId: string, approval: AiTriageApproval)=>{requests.push({ payload, approval });const item=deferred<AiRequestResult<string>>();pending.push(item);return item.promise;}} as unknown as typeof window.bugPocket;
function Host() {
 const [bug, setBug] = useState<BugDetails | null>(initial);
 ref = useRef(bug);
 ref.current = bug;
 current = bug;
 setReport = setBug;
 api = useAiTriage({
  bug, bugRef: ref, settings, developerReadOnly: false, setBug,
  markDirty: () => { dirty++; }, showToast: message => { toasts.push(message); }
 });
 const review = api.aiConfirmation;
 return <>
  <span>{bug?.title}</span>
  {review && <AiSendConfirmationModal
   key={review.version}
   target={review.target}
   firstScreenshot={review.attachment ? { label: screenshotLabel(review.attachment), preview } : null}
   refining={Boolean(review.refinementNote.trim())}
   refreshed={review.refreshed}
   checking={api.checkingAiConfirmation}
   onCancel={api.cancelAiConfirmation}
   onSend={includeScreenshot => { void api.confirmAiSend(includeScreenshot); }}
  />}
 </>;
}
async function verifySelectedProviderCredentialRemoval() {
 const container = document.createElement('div'); document.body.append(container);
 const saved: AiByokConfig = { provider: 'Custom/Local', baseUrl: 'http://localhost:11434/v1', modelId: 'saved-model', customSystemPrompt: 'saved prompt', hasApiKey: true, configuredProviders: { 'Custom/Local': true, OpenAI: true, OpenRouter: false, Gemini: true, Grok: false } };
 const original = JSON.parse(JSON.stringify(saved)) as AiByokConfig;
 const calls: AiConfigSaveInput[] = []; let refreshes = 0;
 window.bugPocket = { onToast: () => () => {}, onSettingsChanged: () => () => {}, getSettings: async () => settings, getAiConfig: async () => ({ ...saved, configuredProviders: { ...saved.configuredProviders } }), saveAiConfig: async (input: AiConfigSaveInput) => { calls.push(input); saved.configuredProviders = { ...saved.configuredProviders, [input.provider]: false }; return { ...saved, configuredProviders: { ...saved.configuredProviders } }; } } as unknown as typeof window.bugPocket;
 const root = createRoot(container);
 try {
  await act(async () => root.render(<ToastProvider><AiSettings mutationReady refresh={async () => { refreshes++; }} /></ToastProvider>));
  const provider = container.querySelector('select')!;
  equal(Array.from(provider.options, option => option.value), ['Gemini'], 'v1 exposes only Gemini even with a stored custom provider');
  equal(container.textContent?.includes('Native Ollama'), false, 'native settings are hidden');
  const inputs = container.querySelectorAll<HTMLInputElement>('.ai-processing-grid input');
  const prompt = container.querySelector('textarea')!;
  const key = container.querySelector<HTMLInputElement>('#ai-api-key-input')!;
  equal(key.value, '', 'saved key is never populated');
  equal(key.placeholder, 'Key saved. Paste a new key to replace it.', 'replacement hint');
  equal(container.textContent?.includes('✓ Key saved'), true, 'saved status remains visible');
  const button = (text: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent === text)!;
  await act(async () => button('Edit Context').click());
  await act(async () => {
   const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
   equal(inputs[0].readOnly, true, 'a custom endpoint cannot be entered');
   setValue.call(inputs[1], 'unsaved-model'); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
   setValue.call(key, 'discard-this-unsaved-key'); key.dispatchEvent(new Event('input', { bubbles: true }));
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(prompt, 'unsaved prompt'); prompt.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => button('Clear Key').click());
  equal(document.querySelector('.confirm-dialog h2')?.textContent, 'Clear the saved Gemini API key from this PC?', 'confirmation identifies the provider');
  await act(async () => document.querySelector<HTMLButtonElement>('.confirm-actions button')!.click());
  equal(calls.length, 0, 'declining clear keeps the saved key');
  equal(key.value, 'discard-this-unsaved-key', 'declining clear preserves the draft key');
  await act(async () => button('Clear Key').click());
  await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
  equal(provider.value, 'Gemini', 'clear preserves the selected provider instead of jumping to the persisted provider');
  equal(inputs[0].value, 'https://generativelanguage.googleapis.com/v1beta/openai', 'clear preserves the Gemini endpoint');
  equal(inputs[1].value, 'unsaved-model', 'clear preserves the draft model');
  equal(prompt.value, 'unsaved prompt', 'clear preserves the draft prompt');
  equal(prompt.readOnly, false, 'clear preserves prompt editing state');
  equal(key.value, '', 'clear discards transient replacement credentials');
  equal(button('Clear Key').disabled, true, 'cleared provider has no saved key');
  equal(container.textContent?.includes('Gemini API key cleared.'), true, 'success identifies the selected provider');
  equal(calls, [{ provider: 'Gemini', baseUrl: '', modelId: '', apiKeyOperation: { action: 'clear' }, customSystemPrompt: '' }], 'clear sends only the selected key operation without draft settings or credentials');
  equal(saved, { ...original, configuredProviders: { ...original.configuredProviders, Gemini: false } }, 'clear leaves persisted active settings and other provider keys unchanged');
  equal(refreshes, 1, 'clear refreshes settings');
  await act(async () => button('Cancel').click());
  equal(prompt.value, original.customSystemPrompt, 'clear preserves the pre-edit prompt for Cancel');
  passed.push('AI settings clears a different provider key without replacing selection or unsaved nonsecret fields');
 } finally { await act(async () => root.unmount()); container.remove(); }
}
async function verifyCredentialRemoval() {
 const container = document.createElement('div'); document.body.append(container);
 for (const scenario of ['insecure legacy', 'empty', 'overlong']) {
  const saved: AiByokConfig = { provider: 'Gemini', baseUrl: 'http://remote.example.test/v1', modelId: 'saved-model', customSystemPrompt: 'saved prompt', hasApiKey: true, configuredProviders: { 'Custom/Local': true, OpenAI: true, OpenRouter: false, Gemini: true, Grok: false } };
  const calls: AiConfigSaveInput[] = []; let refreshes = 0;
  window.bugPocket = { onToast: () => () => {}, onSettingsChanged: () => () => {}, getSettings: async () => settings, getAiConfig: async () => saved, saveAiConfig: async (input: AiConfigSaveInput) => { calls.push(input); return { ...saved, hasApiKey: false, configuredProviders: { ...saved.configuredProviders, Gemini: false } }; } } as unknown as typeof window.bugPocket;
  const root = createRoot(container);
  try {
   await act(async () => root.render(<ToastProvider><AiSettings mutationReady refresh={async () => { refreshes++; }} /></ToastProvider>));
   const inputs = container.querySelectorAll<HTMLInputElement>('.ai-processing-grid input');
   await act(async () => {
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setValue.call(inputs[1], scenario === 'overlong' ? 'x'.repeat(501) : ''); inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
   });
   const clear = Array.from(container.querySelectorAll('button')).find(button => button.textContent?.includes('Clear'));
   if (!clear || clear.disabled) throw new Error('Credential removal must remain available');
   await act(async () => clear.click());
   await act(async () => document.querySelector<HTMLButtonElement>('.confirm-submit')!.click());
   equal(calls.length, 1, 'clear reaches main process despite invalid fields');
   equal(calls[0].apiKeyOperation, { action: 'clear' }, 'explicit clear operation');
   equal(calls[0].baseUrl, '', 'clear omits irrelevant endpoint edits');
   equal(calls[0].modelId, '', 'clear omits irrelevant model edits');
   equal(calls[0].customSystemPrompt, '', 'clear omits irrelevant prompt edits');
   equal(refreshes, 1, 'successful clear refreshes settings');
   equal(inputs[0].value, 'https://generativelanguage.googleapis.com/v1beta/openai', 'invalid stored endpoint is never offered');
   equal(inputs[1].value, scenario === 'overlong' ? 'x'.repeat(501) : '', 'draft model remains after clear');
   equal(container.textContent?.includes('API key cleared.'), true, 'clear success is visible');
   passed.push(`AI settings clears credentials with ${scenario} endpoint/model fields`);
  } finally { await act(async () => root.unmount()); }
 }
 container.remove();
}

async function verifyKeyReplacementAndRetention() {
 const container = document.createElement('div');
 document.body.append(container);
 const root = createRoot(container);
 const config: AiByokConfig = {
  provider: 'Gemini', baseUrl: '', modelId: 'test-model', customSystemPrompt: '', hasApiKey: false,
  configuredProviders: { Gemini: false, OpenAI: false, Grok: false, OpenRouter: false, 'Custom/Local': false }
 };
 const operations: AiConfigSaveInput['apiKeyOperation'][] = [];
 window.bugPocket = {
  ...window.bugPocket, onToast: () => () => {}, getAiConfig: async () => config,
  saveAiConfig: async input => {
   operations.push(input.apiKeyOperation);
   if (input.apiKeyOperation?.action === 'replace') config.hasApiKey = config.configuredProviders.Gemini = true;
   return config;
  }
 };
 try {
  await act(async () => root.render(<ToastProvider><AiSettings mutationReady refresh={async () => {}} /></ToastProvider>));
  const field = container.querySelector<HTMLInputElement>('#ai-api-key-input')!;
  const save = Array.from(container.querySelectorAll('button')).find(button => button.textContent === 'Save AI Settings')!;
  await act(async () => {
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'synthetic-replacement');
   field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => save.click());
  equal(container.querySelector('.toast.success')?.textContent, 'AI Processing settings saved.', 'AI save confirms');
  equal(field.value, '', 'replacement is discarded after save');
  equal(container.textContent?.includes('✓ Key saved'), true, 'saved indicator appears after replace');
  await act(async () => save.click());
  equal(operations, [{ action: 'replace', value: 'synthetic-replacement' }, undefined], 'empty field retains existing key');
  passed.push('AI settings clears the replacement field and preserves a saved key on empty save');
 } finally { await act(async () => root.unmount()); container.remove(); }
}
async function verifyNestedModals() {
 const host = document.body.appendChild(document.createElement('div'));
 const previouslyInert = document.body.appendChild(document.createElement('div'));
 previouslyInert.inert = true;
 const root = createRoot(host);
 function Stack({ nested }: { nested: boolean }) {
  return <ModalDialog aria-label="Outer"><button>Open details</button>
   {nested && <ModalDialog aria-label="Busy" role="alertdialog"><p>In progress</p></ModalDialog>}
  </ModalDialog>;
 }
 try {
  await act(async () => root.render(<Stack nested={false} />));
  const outer = document.querySelector<HTMLDialogElement>('dialog[aria-label="Outer"]')!;
  const opener = outer.querySelector('button')!;
  opener.focus();
  await act(async () => root.render(<Stack nested />));
  const inner = document.querySelector<HTMLDialogElement>('dialog[aria-label="Busy"]')!;
  equal([host.inert, outer.inert, inner.inert], [true, true, false], 'only the top modal can receive input');
  opener.focus();
  equal(document.activeElement === inner, true, 'modal without controls retains focus');
  inner.dispatchEvent(new Event('cancel', { cancelable: true }));
  equal(inner.matches(':modal'), true, 'progress cannot dismiss itself on Escape');
  await act(async () => root.render(<Stack nested={false} />));
  equal([outer.inert, host.inert, document.activeElement === opener], [false, true, true], 'closing inner restores the outer dialog and its opener');
  document.body.inert = true;
  await Promise.resolve();
  equal(outer.inert, true, 'lifecycle pause also suspends the top dialog');
  document.body.inert = false;
  await Promise.resolve();
  equal(outer.inert, false, 'resuming draft input restores the top dialog');
  await act(async () => root.render(null));
  equal([host.inert, previouslyInert.inert], [false, true], 'closing restores only prior interactive siblings');
  passed.push('Shared modals isolate stacked dialogs, protect busy operations and restore background and focus');
 } finally {
  document.body.inert = false;
  await act(async () => root.unmount());
  host.remove();
  previouslyInert.remove();
 }
}
async function run(){
 const container=document.createElement('div');document.body.append(container);let root=createRoot(container);
 async function reset(){await act(async()=>root.unmount());root=createRoot(container);pending=[];requests=[];currentTarget=target;toasts=[];dirty=0;cancelled=[];await act(async()=>root.render(<Host/>));}
 async function open(refinementNote?: string) { await act(async () => api.requestAiConfirmation(refinementNote)); }
 async function approve(includeScreenshot = false) {
  let done!: Promise<void>;
  await act(async () => { done = api.confirmAiSend(includeScreenshot); await Promise.resolve(); });
  return { done };
 }
 async function start() { await open(); return approve(); }
 const confirmationDialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
 const screenshotChoice = () => confirmationDialog()?.querySelector<HTMLInputElement>('input[type="checkbox"]');
 async function clickConfirmationButton(label: string) {
  const button = Array.from(confirmationDialog()?.querySelectorAll('button') ?? []).find(item => item.textContent === label);
  if (!button) throw new Error('Missing confirmation button ' + label);
  await act(async () => button.click());
 }
 async function optIntoScreenshot() {
  const checkbox = screenshotChoice();
  if (!checkbox) throw new Error('Missing screenshot checkbox');
  const label = checkbox.labels?.[0];
  if (!label || label.control !== checkbox || !label.textContent?.includes('Also send this screenshot')) {
   throw new Error('Screenshot checkbox must be associated with its visible label');
  }
  await act(async () => label.click());
 }
 async function edit(field:keyof BugDetails,value:string){await act(async()=>{api.noteUserEdit(field);const next={...ref.current!,[field]:value};ref.current=next;setReport(next);});}
 async function complete(index:number,value:unknown){await act(async()=>pending[index].resolve({status:'completed',value:JSON.stringify(value)}));}
 await act(async()=>root.render(<Host/>));
 await act(async () => setReport({ ...initial, attachments: [screenshot] }));
 await open();
 const details = confirmationDialog()?.querySelector('details');
 if (!details) throw new Error('Missing destination details');
 equal(details.open, false, 'the full endpoint is initially collapsed');
 await act(async () => details.querySelector('summary')!.click());
 equal(details.open, true, 'Details expands the endpoint');
 equal(details.querySelector('code')?.textContent, target.endpoint, 'Details shows the complete bridge-selected endpoint');
 equal(confirmationDialog()?.textContent?.includes('report text and context'), true, 'the confirmation explains what is sent');
 equal(confirmationDialog()?.textContent?.includes(screenshot.content_hash!), false, 'the content hash is not shown');
 equal(screenshotChoice()?.labels?.[0].querySelector('img')?.getAttribute('src'), preview, 'confirmation previews the first screenshot');
 equal(screenshotChoice()?.checked, false, 'screenshot choice initially unchecked');
 equal(requests.length, 0, 'opening confirmation does not dispatch');
 await clickConfirmationButton('Send text only');
 equal(requests.length, 1, 'default request is dispatched once');
 equal(Object.hasOwn(requests[0].payload, 'attachment_id'), false, 'default request omits attachment_id');
 await complete(0, { title: 'default text' });
 passed.push('AI confirmation defaults to text-only with a screenshot available');

 await reset();
 await act(async () => setReport({ ...initial, attachments: [screenshot] }));
 await open();
 await optIntoScreenshot();
 await clickConfirmationButton('Send with screenshot');
 equal(requests[0].payload.attachment_id, String(screenshot.id), 'only the opted-in first screenshot is sent');
 equal(requests[0].approval.attachment?.contentHash, screenshot.content_hash, 'approval identifies the chosen bytes');
 await complete(0, { title: 'opted in' });
 passed.push('AI confirmation sends the first screenshot only after explicit opt-in');

 await reset();
 await open('  update the steps  ');
 equal(confirmationDialog()?.textContent?.includes('Confirm AI refinement'), true, 'refinement has its own confirmation');
 equal(confirmationDialog()?.textContent?.includes('your correction'), true, 'refinement discloses the correction');
 equal(screenshotChoice(), null, 'no checkbox without an attachment');
 equal(confirmationDialog()?.querySelector('.ai-screenshot-choice'), null, 'no screenshot row or timing hint without an attachment');
 equal(requests.length, 0, 'refinement waits for approval');
 await clickConfirmationButton('Cancel');
 equal(requests.length, 0, 'cancelled confirmation cannot send');
 equal(confirmationDialog(), null, 'Cancel closes the dialog');
 await open('  update the steps  ');
 await clickConfirmationButton('Send text only');
 equal(requests[0].payload.refinement_note, 'update the steps', 'refinement instructions use the existing request');
 equal(Object.hasOwn(requests[0].payload, 'attachment_id'), false, 'refinement is text-only by default');
 await complete(0, { title: 'refined' });
 passed.push('Confirmation cancellation prevents dispatch and refinement needs separate approval');

 await reset();
 await act(async () => setReport({ ...initial, attachments: [screenshot] }));
 await open();
 await optIntoScreenshot();
 currentTarget = { ...target, endpoint: 'https://new.example.test/v1/chat/completions' };
 await clickConfirmationButton('Send with screenshot');
 equal(requests.length, 0, 'changed destination invalidates the approval');
 equal(confirmationDialog()?.textContent?.includes(currentTarget.endpoint), true, 'refresh displays the current destination');
 equal(confirmationDialog()?.querySelector('[role="status"]')?.textContent?.includes('request details changed'), true, 'refresh announces the changed request');
 equal(screenshotChoice()?.checked, false, 'refreshed confirmation resets the screenshot choice');
 await clickConfirmationButton('Send text only');
 equal(requests[0].approval.target.endpoint, currentTarget.endpoint, 'new approval binds the refreshed destination');
 equal(Object.hasOwn(requests[0].payload, 'attachment_id'), false, 'old screenshot opt-in is discarded');
 await complete(0, { title: 'refreshed' });
 passed.push('Changed destination is shown for renewed consent before sending');

 await reset();
 await start();await edit('severity','High');await complete(0,{title:'generated'});equal(current?.severity,'High','unrelated edit');equal(current?.title,'generated','explicit AI works');passed.push('AI preserves unrelated edits and applies only generated fields');
 await reset();await start();await edit('title','human');await complete(0,{title:'AI',expectedResult:'new expected'});equal(current?.title,'human','same-field conflict');equal(current?.expected_result,'new expected','unmodified target merges');passed.push('AI preserves newer target-field edits');
 await reset();await start();await edit('title','temporary');await edit('title','original');await complete(0,{title:'AI'});equal(current?.title,'original','edit then revert version');passed.push('AI respects edit versions even after reverting a value');
 await reset();const a=await start();await start();equal(pending.length,1,'busy call ignored');await act(async()=>api.cancelAi());const b=await start();await complete(1,{title:'B'});await complete(0,{title:'A'});await a.done;await b.done;equal(current?.title,'B','newer request wins');equal(cancelled.length,1,'older transport cancelled');passed.push('busy calls are ignored and cancelled late AI cannot replace a newer result');
 await reset();const c=await start();await act(async()=>api.cancelAi());await c.done;equal(api.triaging,false,'cancel loading');await complete(0,{title:'late'});equal(current?.title,'original','late cancellation');equal(toasts.length,0,'silent cancellation');passed.push('explicit cancellation clears busy state and ignores late success');
 await reset();await start();await act(async()=>pending[0].resolve({status:'timed_out',message:'AI timed out'}));equal(api.triaging,false,'timeout loading');equal(toasts,['AI request timed out after 120 seconds. Try again.'],'timeout distinct');passed.push('timeout clears busy state and reports timeout');
 await reset();await start();await act(async()=>pending[0].resolve({status:'failed',message:JSON.stringify({code:'AI_SERVER'})}));equal(api.triaging,false,'failure loading');equal(toasts.length,1,'provider failure visible');equal(toasts[0],getAiErrorMessage('AI_SERVER'),'public provider failure guidance');passed.push('public provider failure is distinct from cancellation');
 await reset();await start();const untrustedFailure='provider unavailable';await act(async()=>pending[0].resolve({status:'failed',message:untrustedFailure}));equal(api.triaging,false,'untrusted failure loading');equal(toasts.length,1,'untrusted failure visible');equal(toasts[0],getAiErrorMessage('AI_FAILED'),'untrusted failure uses generic fixed guidance');equal(toasts[0].includes(untrustedFailure),false,'untrusted failure text stays hidden');passed.push('untrusted failure text is replaced by generic fixed guidance');
 await reset();await start();await act(async()=>setReport({...initial,id:2}));await complete(0,{title:'old report'});equal(current?.id,2,'navigation id');equal(current?.title,'original','navigation ignores result');passed.push('report navigation invalidates pending AI');
 await reset();await start();await act(async()=>shutdown?.());await complete(0,{title:'after shutdown'});equal(current?.title,'original','shutdown ignores late result');equal(api.triaging,false,'shutdown clears busy state');passed.push('shutdown invalidates renderer result before draft flush');
 await reset();await start();const before=dirty;await act(async()=>root.unmount());await complete(0,{title:'unmounted'});equal(dirty,before,'unmount no mutation');equal(cancelled.length,1,'unmount cancels transport');passed.push('unmount cancels AI and blocks late mutation');
 await verifyConfirmationFocus({ ...target, fallbackModels: ['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'] }, screenshot, preview, passed);
 await verifyNestedModals();
 await verifySelectedProviderCredentialRemoval();
 await verifyCredentialRemoval();
 await verifyKeyReplacementAndRetention();
}
void run().then(()=>{window.aiLifecycleResult={passed};}).catch(error=>{window.aiLifecycleResult={passed,error:error.stack||String(error)};});
