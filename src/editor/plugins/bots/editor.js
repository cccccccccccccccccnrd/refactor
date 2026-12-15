import {
  EditorState, EditorView, tooltips, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  defaultKeymap, history, historyKeymap, indentWithTab, indentUnit, indentOnInput, bracketMatching,
  javascriptLanguage, syntaxHighlighting, HighlightStyle, tags, autocompletion, acceptCompletion, closeBrackets, closeBracketsKeymap,
  ifNotIn, snippetCompletion, syntaxTree, startCompletion, hoverTooltip, linter,
} from '/vendor/codemirror/codemirror.js';
import { ACTIONS as actions } from './personalities.js';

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

const help = {
  writeArticle: 'Write or revisit text, pause and revise it. Occasionally lay out a full spread.',
  designLayout: 'Place or revisit an object, move it, sometimes copy it, then style it.',
  explore: 'Wander around a page and inspect its contents.',
  socialize: 'Follow a participant and look around their page.',
  wander: 'Move the cursor around an inside page.',
  look: 'Pause over an object without changing it.',
  follow: 'Follow another participant’s cursor.',
  followSomeone: 'Follow another participant’s cursor. Use follow in choose().',
  addText: 'Add a text box and type generated text.',
  retype: 'Rewrite or extend one of this bot’s text boxes.',
  drag: 'Move one of this bot’s objects on the page.',
  restyle: 'Change the appearance of one of this bot’s objects.',
  duplicate: 'Copy one of this bot’s objects.',
  layer: 'Bring an object to the front or send it to the back.',
  cross: 'Drag an object across the fold.',
  addShape: 'Draw a random shape.',
  addImage: 'Place a generated image.',
  addSpread: 'Add two pages and lay out an article.',
  moveSpread: 'Move one of this bot’s spreads up or down.',
  idle: 'Hide the cursor and pause for a few seconds.',
  write: 'Type 1–500 characters into a new text box.',
  sleep: 'Pause for 0–60,000 milliseconds.',
  choose: 'Pick one action by relative weight. Zero skips it. The last behavior gets a quarter of its weight on the next choice.',
  stamp: 'Point at { x, y } in mm. Add shape or text to place an object. Page defaults to 1.',
  width: 'Page width in millimetres.',
  height: 'Page height in millimetres.',
  pages: 'Number of inside pages, excluding the cover.',
};

const stamp = {
  x: [8, 'Distance from the left edge in mm, up to bot.width.'],
  y: [12, 'Distance from the top edge in mm, up to bot.height.'],
  page: [1, 'Inside page number from 1 to bot.pages. Defaults to 1.'],
  shape: ["'rect'", "Use 'rect', 'ellipse', 'burst' or 'line'. Omit text."],
  text: ["'hello'", 'Up to 80 characters. Omit shape.'],
};

function objectFields(state, object) {
  if (object?.name !== 'ObjectExpression' || object.parent.name !== 'ArgList') return null;
  const callee = object.parent.prevSibling;
  if (!callee) return null;
  const name = state.sliceDoc(callee.from, callee.to);
  if (name === 'bot.choose') return actions;
  if (name === 'bot.stamp') return Object.keys(stamp);
  return null;
}

function botMember(state, node) {
  if (node.name !== 'PropertyName' || node.parent.name !== 'MemberExpression') return null;
  if (state.sliceDoc(node.parent.from, node.from) !== 'bot.') return null;
  return state.sliceDoc(node.from, node.to);
}

function keyName(state, key) {
  return state.sliceDoc(key.from, key.to).replace(/^['"]|['"]$/g, '');
}

function hover({ state }, pos, side) {
  const node = syntaxTree(state).resolveInner(pos, side);
  const name = botMember(state, node);
  let title, description;
  if (name) {
    const option = options.find(o => o.label === name);
    if (!option) return null;
    title = 'bot.' + name + (option.type === 'method' ? option.detail : '');
    description = help[name];
  } else if (node.parent?.name === 'Property' && node.parent.firstChild.from === node.from) {
    const fields = objectFields(state, node.parent.parent);
    const key = keyName(state, node);
    if (!fields?.includes(key)) return null;
    title = key + (fields === actions ? ': weight' : '');
    description = fields === actions ? help[key] + ' Higher weights are more likely; 0 skips it.' : stamp[key][1];
  } else return null;
  return { pos: node.from, end: node.to, above: true, create() {
    const dom = document.createElement('div');
    dom.className = 'bot-help';
    const signature = document.createElement('strong');
    signature.textContent = title;
    dom.append(signature, description);
    return { dom };
  } };
}

function diagnostics({ state }) {
  const warnings = [];
  function warn({ from, to }, message) {
    warnings.push({ from, to, severity: 'warning', message });
  }
  syntaxTree(state).iterate({ enter(ref) {
    if (ref.name === 'PropertyName') {
      const name = botMember(state, ref.node);
      if (name && !Object.hasOwn(help, name)) warn(ref, 'Unknown bot member: ' + name);
    }
    if (ref.name !== 'ObjectExpression') return;
    const fields = objectFields(state, ref.node);
    if (!fields) return;
    for (const prop of ref.node.getChildren('Property')) {
      const key = prop.firstChild;
      if (!key || !['PropertyDefinition', 'String'].includes(key.name)) continue;
      const name = keyName(state, key);
      if (!fields.includes(name)) {
        warn(key, fields === actions ? 'Unknown action: ' + name + '. This weight is ignored.' : 'Unknown stamp option: ' + name);
        continue;
      }
      const value = prop.getChild(':')?.nextSibling;
      if (!value || fields !== actions) continue;
      // Only flag known literals. Variables and expressions may resolve to valid numbers.
      const raw = state.sliceDoc(value.from, value.to);
      if (['String', 'BooleanLiteral', 'null', 'ObjectExpression', 'ArrayExpression', 'TemplateString', 'RegExp'].includes(value.name)
          || (value.name === 'Number' && !Number.isFinite(Number(raw.replaceAll('_', ''))))
          || (value.name === 'UnaryExpression' && raw.startsWith('-') && value.lastChild?.name === 'Number')) {
        warn(value, 'Weight must be a non-negative number. Use 0 to skip this action.');
      }
    }
  } });
  return warnings;
}

function propertyOptions(state, pos, explicit) {
  const node = syntaxTree(state).resolveInner(pos, -1);
  let object = node;
  while (object && object.name !== 'ObjectExpression') object = object.parent;
  const fields = objectFields(state, object);
  if (!fields) return null;

  const props = object.getChildren('Property');
  const key = props.find(p => p.from <= pos && pos <= p.firstChild.to)?.firstChild;
  if (key && key.name !== 'PropertyDefinition') return null;
  const from = key?.from ?? pos;
  let before = object.childBefore(from);
  while (before?.type.is('Comment') && before.to <= pos) before = before.prevSibling;
  if (before?.name !== '{' && before?.name !== ',') return null;
  if (!key && before.to > pos) return null;

  const used = new Set(props.map(p => keyName(state, p.firstChild)));
  const rename = key?.nextSibling?.name === ':';
  const comma = object.childAfter(key?.to ?? pos)?.name === 'Property' ? ', ' : '';
  // Allow renaming even when all available keys are present.
  const unused = fields.filter(name => !used.has(name));
  const options = (unused.length ? unused : fields).map(label => {
    const option = { label, type: 'property', detail: used.has(label) ? 'already set' : '' };
    const value = fields === actions ? 1 : stamp[label][0];
    return rename ? option : snippetCompletion(`${label}: \${1:${value}}${comma}`, option);
  });
  return { from, to: key?.to ?? pos, options, filter: !(explicit && rename) };
}

const complete = ifNotIn(['LineComment', 'BlockComment', 'String', 'TemplateString', 'RegExp'], (context) => {
  const match = context.matchBefore(/\bbot\.\w*$/);
  if (!match) return propertyOptions(context.state, context.pos, context.explicit);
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
      lineNumbers({ formatNumber: n => String(n).padStart(2, '0') }),
      highlightActiveLine(), highlightActiveLineGutter(), history(), javascriptLanguage,
      EditorView.theme({}, { dark: true }), syntaxHighlighting(neon), bracketMatching(), closeBrackets(), indentOnInput(), EditorView.lineWrapping,
      EditorState.tabSize.of(2), indentUnit.of('  '),
      EditorView.contentAttributes.of({ 'aria-label': 'bot program', spellcheck: 'false', autocapitalize: 'off' }),
      tooltips({ tooltipSpace: () => host.getBoundingClientRect() }),
      hoverTooltip(hover, { hideOnChange: true }), linter(diagnostics, { delay: 250 }),
      autocompletion({ override: [complete] }),
      EditorView.domEventHandlers({ click(event, view) {
        const { main } = view.state.selection;
        if (main.empty && event.target.closest('.cm-content') && propertyOptions(view.state, main.head, true)) startCompletion(view);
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
