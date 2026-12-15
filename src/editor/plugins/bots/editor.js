import {
  Compartment, EditorState, EditorView, tooltips, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  defaultKeymap, history, historyKeymap, indentWithTab, indentUnit, indentOnInput, bracketMatching,
  javascriptLanguage, oneDark, autocompletion, acceptCompletion, closeBrackets, closeBracketsKeymap,
  ifNotIn, snippetCompletion,
} from '/vendor/codemirror/codemirror.js';
import { PERSONALITIES } from './personalities.js';

const options = [
  ...[...Object.keys(PERSONALITIES.writer), 'followSomeone'].map((name) => ({
    label: name, type: 'method', detail: '()', apply: `${name}()`,
  })),
  snippetCompletion("write('${1:hello}')", { label: 'write', type: 'method', detail: '(text)' }),
  snippetCompletion('sleep(${1:1000})', { label: 'sleep', type: 'method', detail: '(ms)' }),
  snippetCompletion('choose(\\{ wander: ${1:1} \\})', { label: 'choose', type: 'method', detail: '(weights)' }),
  snippetCompletion('stamp(\\{ x: ${1:8}, y: ${2:12} \\})', { label: 'stamp', type: 'method', detail: '(options)' }),
  ...['width', 'height', 'pages'].map((label) => ({ label, type: 'property', detail: label === 'pages' ? 'inside pages' : 'mm' })),
];

const complete = ifNotIn(['LineComment', 'BlockComment', 'String', 'TemplateString', 'RegExp'], (context) => {
  const match = context.matchBefore(/\bbot\.\w*$/);
  if (!match) return null;
  return { from: match.from + 4, options, validFor: /^\w*$/ };
});

function problem(text) {
  if (!text.trim()) return 'empty draft';
  let error;
  javascriptLanguage.parser.parse(text).iterate({ enter(node) {
    if (!error && node.type.isError) error = `check line ${text.slice(0, node.from).split('\n').length}`;
  } });
  return error;
}

export function editScript(h, name, key, script, apply) {
  const draft = key + ':draft';
  const doc = localStorage.getItem(draft) ?? script;
  const status = h('span.note', { role: 'status' }, problem(doc) || 'autosave');
  const unit = new Compartment();
  const indent = h('select', { 'aria-label': 'indentation' },
    h('option', { value: '  ' }, '2 spaces'), h('option', { value: '    ' }, '4 spaces'), h('option', { value: '\t' }, 'tabs'));
  indent.value = localStorage.getItem('refactor:bot:indent') || (/^\t/m.test(doc) ? '\t' : '  ');
  if (!indent.value) indent.selectedIndex = 0;
  const host = h('div.bot-code');
  const dialog = h('dialog.bot-editor', { 'aria-labelledby': 'bot-title' },
    h('div.bot-editor-bar', h('h2', { id: 'bot-title' }, name), status, indent, h('button', { onclick: () => dialog.close() }, 'done')),
    host);

  // Keep incomplete drafts recoverable without replacing the runnable version.
  let pending;
  function save(text) {
    const error = problem(text);
    pending = undefined;
    try {
      if (error) localStorage.setItem(draft, text);
      else {
        localStorage.setItem(key, text);
        localStorage.removeItem(draft);
        pending = text;
      }
      status.textContent = error ? `draft saved · ${error}` : 'saved';
    } catch {
      status.textContent = 'could not save';
    }
  }

  document.body.append(dialog);
  dialog.showModal();
  const view = new EditorView({
    parent: host, doc,
    extensions: [
      lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), history(), javascriptLanguage,
      oneDark, bracketMatching(), closeBrackets(), indentOnInput(), EditorView.lineWrapping,
      EditorState.tabSize.of(4), unit.of(indentUnit.of(indent.value)),
      EditorView.contentAttributes.of({ 'aria-label': 'bot script', spellcheck: 'false', autocapitalize: 'off' }),
      tooltips({ tooltipSpace: () => host.getBoundingClientRect() }),
      autocompletion({ override: [complete] }),
      keymap.of([{ key: 'Tab', run: acceptCompletion }, indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
      EditorState.changeFilter.of((tr) => {
        if (tr.newDoc.length <= 8192) return true;
        status.textContent = '8192 character limit';
        return false;
      }),
      EditorView.updateListener.of((update) => { if (update.docChanged) save(update.state.doc.toString()); }),
    ],
  });
  indent.onchange = () => {
    view.dispatch({ effects: unit.reconfigure(indentUnit.of(indent.value)) });
    view.focus();
    try { localStorage.setItem('refactor:bot:indent', indent.value); }
    catch { status.textContent = 'could not save indentation'; }
  };
  dialog.onclose = () => {
    view.destroy();
    dialog.remove();
    if (pending && pending !== script) apply(pending);
  };
  view.focus();
}
