import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import * as React from 'react';
import * as jsxRuntime from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import compiler from 'typescript';
import type { AiSendConfirmationModal } from './AiSendConfirmationModal';

type ModalProps = React.ComponentProps<typeof AiSendConfirmationModal>;

function renderConfirmation(target: ModalProps['target']): string {
  const filename = resolve(__dirname, 'AiSendConfirmationModal.tsx');
  const { outputText } = compiler.transpileModule(readFileSync(filename, 'utf8'), {
    fileName: filename,
    compilerOptions: {
      target: compiler.ScriptTarget.ES2022,
      module: compiler.ModuleKind.CommonJS,
      jsx: compiler.JsxEmit.ReactJSX
    }
  });
  const exports: { AiSendConfirmationModal?: typeof AiSendConfirmationModal } = {};
  // Keep React's rendering and hooks. Unwrap only the portal so the exact dialog renders without Electron.
  const dependencies: Record<string, unknown> = {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    'react-dom': { createPortal: (contents: React.ReactNode) => contents }
  };
  runInNewContext(outputText, {
    exports, document: { body: {} },
    require(moduleName: string) {
      assert.ok(Object.hasOwn(dependencies, moduleName), moduleName);
      return dependencies[moduleName];
    }
  }, { filename, timeout: 2_000 });
  assert.ok(exports.AiSendConfirmationModal);
  return renderToStaticMarkup(React.createElement(exports.AiSendConfirmationModal, {
    target, firstScreenshot: { preview: 'data:image/png;base64,AAAA' }, refining: false, refreshed: false, checking: false,
    onCancel: () => {}, onSend: () => {}
  }));
}

test('Gemini fallback disclosure renders the preferred model, then fallbacks, with screenshot opt-in unchecked', () => {
  const models = ['gemini-custom', 'gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash'];
  const markup = renderConfirmation({
    provider: 'Gemini', endpoint: 'https://synthetic.invalid/chat/completions', workspaceId: null,
    model: models[0], fallbackModels: models.slice(1)
  });
  assert.match(markup, /Sends to: Gemini \(Google\)/);
  assert.match(markup, /<details><summary>Details<\/summary><code>https:\/\/synthetic.invalid\/chat\/completions<\/code><\/details>/);
  assert.match(markup, /Fallbacks:/);
  let index = -1;
  for (const model of models) {
    const next = markup.indexOf(model, index + 1);
    assert.ok(next > index, model);
    index = next;
  }
  const checkbox = markup.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0];
  assert.ok(checkbox, 'first screenshot opt-in is available');
  assert.doesNotMatch(checkbox, /\bchecked\b/);
  assert.match(markup, /Also send the first screenshot/);
  assert.match(markup, /Text only is usually ready in a few seconds\. Including the screenshot takes up to a minute but gives more specific suggestions\./);
  assert.match(checkbox, /aria-describedby="[^"]*-timing/);
  assert.match(markup, /Send text only/);
});

test('confirmation omits a fallback line for a target with no fallback models', () => {
  const markup = renderConfirmation({
    provider: 'Ollama', endpoint: 'http://localhost:11434/api/chat', workspaceId: null,
    model: 'retained:7b', fallbackModels: []
  });
  assert.match(markup, /retained:7b/);
  assert.match(markup, /Sends to: Ollama/);
  assert.doesNotMatch(markup, /Fallbacks:/);
});
