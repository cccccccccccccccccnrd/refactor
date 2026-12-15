import {
  EditorState, EditorView, tooltips, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  defaultKeymap, history, historyKeymap, indentWithTab, indentUnit, indentOnInput, bracketMatching,
  javascriptLanguage, syntaxHighlighting, HighlightStyle, tags, autocompletion, acceptCompletion, closeBrackets, closeBracketsKeymap,
  ifNotIn, snippetCompletion, syntaxTree, startCompletion,
} from '/vendor/codemirror/codemirror.js';
import { PERSONALITIES } from './personalities.js';

const neon = HighlightStyle.define([
  { tag: tags.keyword, color: '#ff61ce' },
  { tag: tags.variableName, color: '#c19aff' },
  { tag: tags.propertyName, color: '#45eaff' },
  { tag: [tags.function(tags.propertyName), tags.function(tags.variableName)], color: '#b0ff68' },
  { tag: [tags.number, tags.bool], color: '#ffdb55' },
  { tag: [tags.string, tags.regexp], color: '#ff936c' },
  { tag: tags.operator, color: '#ff85ac' },
  { tag: tags.comment, color: '#98a3c7', fontStyle: 'italic' },
]);

const actions = Object.keys(PERSONALITIES.writer);
const options = [
  ...[...actions, 'followSomeone'].map((name) => ({
    label: name, type: 'method', detail: '()', apply: `${name}()`,
  })),
  snippetCompletion("write('${1:hello}')", { label: 'write', type: 'method', detail: '(text)' }),
  snippetCompletion('sleep(${1:1000})', { label: 'sleep', type: 'method', detail: '(ms)' }),
  snippetCompletion('choose(\\{ wander: ${1:1} \\})', { label: 'choose', type: 'method', detail: '(weights)' }),
  snippetCompletion('stamp(\\{ x: ${1:8}, y: ${2:12} \\})', { label: 'stamp', type: 'method', detail: '(options)' }),
  ...['width', 'height', 'pages'].map((label) => ({ label, type: 'property', detail: label === 'pages' ? 'inside pages' : 'mm' })),
];

function weightOptions(state, pos, explicit) {
  const node = syntaxTree(state).resolveInner(pos, -1);
  let object = node;
  while (object && object.name !== 'ObjectExpression') object = object.parent;
  if (object?.name !== 'ObjectExpression' || object.parent.name !== 'ArgList') return null;
  const callee = object.parent.prevSibling;
  if (!callee || state.sliceDoc(callee.from, callee.to) !== 'bot.choose') return null;

  const props = object.getChildren('Property');
  const key = props.find(p => p.from <= pos && pos <= p.firstChild.to)?.firstChild;
  if (key && key.name !== 'PropertyDefinition') return null;
  const from = key?.from ?? pos;
  let before = object.childBefore(from);
  while (before?.type.is('Comment') && before.to <= pos) before = before.prevSibling;
  if (before?.name !== '{' && before?.name !== ',') return null;
  if (!key && before.to > pos) return null;

  const used = new Set(props.map(p => state.sliceDoc(p.from, p.firstChild.to).replace(/^['"]|['"]$/g, '')));
  const rename = key?.nextSibling?.name === ':';
  const comma = object.childAfter(key?.to ?? pos)?.name === 'Property' ? ', ' : '';
  // The starter script already lists every action.
  const unused = actions.filter(name => !used.has(name));
  const options = (unused.length ? unused : actions).map(label => {
    const option = { label, type: 'property', detail: used.has(label) ? 'already set' : '' };
    return rename ? option : snippetCompletion(`${label}: \${1:1}${comma}`, option);
  });
  return { from, to: key?.to ?? pos, options, filter: !(explicit && rename) };
}

const complete = ifNotIn(['LineComment', 'BlockComment', 'String', 'TemplateString', 'RegExp'], (context) => {
  const match = context.matchBefore(/\bbot\.\w*$/);
  if (!match) return weightOptions(context.state, context.pos, context.explicit);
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

export function editScript(host, key, script, apply, toast, showSaveStatus) {
  const draft = key + ':draft';
  const doc = localStorage.getItem(draft) ?? script;

  // Keep incomplete drafts recoverable without replacing the runnable version.
  let pending, warning = problem(doc);
  function save(text) {
    showSaveStatus('saving…');
    const error = problem(text);
    pending = undefined;
    try {
      if (error) localStorage.setItem(draft, text);
      else {
        localStorage.setItem(key, text);
        localStorage.removeItem(draft);
        pending = text;
      }
      warning = error && `draft saved · ${error}`;
    } catch {
      warning = 'could not save program';
      showSaveStatus('not saved');
    }
  }

  const view = new EditorView({
    parent: host, doc,
    extensions: [
      lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), history(), javascriptLanguage,
      EditorView.theme({}, { dark: true }), syntaxHighlighting(neon), bracketMatching(), closeBrackets(), indentOnInput(), EditorView.lineWrapping,
      EditorState.tabSize.of(2), indentUnit.of('  '),
      EditorView.contentAttributes.of({ 'aria-label': 'bot program', spellcheck: 'false', autocapitalize: 'off' }),
      tooltips({ tooltipSpace: () => host.getBoundingClientRect() }),
      autocompletion({ override: [complete] }),
      EditorView.domEventHandlers({ click(event, view) {
        const { main } = view.state.selection;
        if (main.empty && event.target.closest('.cm-content') && weightOptions(view.state, main.head, true)) startCompletion(view);
      } }),
      keymap.of([{ key: 'Tab', run: acceptCompletion }, indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
      EditorState.changeFilter.of((tr) => {
        if (tr.newDoc.length <= 8192) return true;
        toast('8192 character limit');
        return false;
      }),
      EditorView.updateListener.of((update) => { if (update.docChanged) save(update.state.doc.toString()); }),
    ],
  });
  view.focus();
  host.applyScript = () => {
    if (warning) {
      toast(warning);
      return false;
    }
    if (pending && pending !== script) {
      script = pending;
      apply(script);
    }
    return true;
  };
  return () => {
    view.destroy();
    host.applyScript();
  };
}
