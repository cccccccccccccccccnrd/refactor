# CodeMirror 6

Served locally on demand. To regenerate in a temporary directory:

```sh
npm install --ignore-scripts esbuild@0.28.2 @marijn/find-cluster-break@1.0.4 @codemirror/state@6.7.6 style-mod@4.1.5 w3c-keyname@2.2.8 crelt@1.0.7 @codemirror/view@6.44.3 @lezer/common@1.5.7 @lezer/highlight@1.2.5 @codemirror/streamparser@6.0.0 @codemirror/language@6.13.1 @codemirror/commands@6.11.2 @lezer/lr@1.4.14 @lezer/javascript@1.5.8 @codemirror/autocomplete@6.20.4 @codemirror/lint@6.9.8 @codemirror/lang-javascript@6.2.5
printf '%s\n' "export { EditorState } from '@codemirror/state';
export { EditorView, hoverTooltip, tooltips, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter } from '@codemirror/view';
export { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
export { syntaxTree, bracketMatching, indentUnit, indentOnInput, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
export { javascriptLanguage } from '@codemirror/lang-javascript';
export { startCompletion, acceptCompletion, autocompletion, closeBrackets, closeBracketsKeymap, ifNotIn, snippetCompletion } from '@codemirror/autocomplete';
export { linter } from '@codemirror/lint';
export { tags } from '@lezer/highlight';" > entry.js
npx esbuild entry.js --bundle --format=esm --minify --outfile=codemirror.js
```

Copy the bundle here and update LICENSE when changing versions.
