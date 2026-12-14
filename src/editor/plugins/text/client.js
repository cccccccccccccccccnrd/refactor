// Text boxes. Double-click to type; everyone sees the text appear live.
export default function (zine) {
  const style = (node, el) => {
    const p = el.props;
    Object.assign(node.style, {
      fontFamily: zine.fontCss(p.font || 'Comic Code'),
      fontSize: `${p.size ?? 12}pt`,
      lineHeight: String(p.leading ?? 1.2),
      letterSpacing: `${p.tracking ?? 0}em`,
      fontWeight: p.bold ? '700' : '400',
      fontStyle: p.italic ? 'italic' : 'normal',
      textTransform: p.upper ? 'uppercase' : 'none',
      textAlign: p.align || 'left',
      color: p.color || '#000000',
      background: p.bg || 'transparent',
      padding: `${p.pad ?? 0}mm`,
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      display: 'flex',
      flexDirection: 'column',
      justifyContent: { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[p.valign || 'top'],
    });
  };

  zine.registerElement('text', {
    label: 'Text',
    icon: 'T',
    create: () => ({ w: 70, h: 24, props: { text: 'Double-click to write', font: 'Comic Code', size: 14 } }),
    render(node, el, ctx) {
      style(node, el);
      let span = node.firstChild;
      if (!span || span.nodeName !== 'DIV') node.replaceChildren((span = document.createElement('div')));
      span.textContent = el.props.text ?? '';
      if (ctx.mode === 'editor') {
        // mark boxes whose text doesn't fit, so nobody prints cut-off words
        requestAnimationFrame(() => node.classList.toggle('text-overflow', node.scrollHeight > node.clientHeight + 1));
      }
    },
    edit(node, el, ctx) {
      const span = node.firstChild;
      span.contentEditable = 'plaintext-only';
      if (span.contentEditable !== 'plaintext-only') span.contentEditable = 'true';
      span.spellcheck = false;
      span.focus();
      // put the caret at the end
      const range = document.createRange();
      range.selectNodeContents(span);
      range.collapse(false);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const onInput = () => ctx.commit({ text: span.innerText.replace(/\n$/, '') });
      const onBlur = () => ctx.done();
      const onPaste = (e) => {
        // paste as plain text only
        e.preventDefault();
        document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      };
      span.addEventListener('input', onInput);
      span.addEventListener('blur', onBlur);
      span.addEventListener('paste', onPaste);
      return () => {
        onInput();
        span.removeEventListener('input', onInput);
        span.removeEventListener('blur', onBlur);
        span.removeEventListener('paste', onPaste);
        span.contentEditable = 'false';
        getSelection().removeAllRanges();
      };
    },
    fields: [
      { key: 'text', label: 'text', type: 'textarea' },
      { key: 'font', label: 'font', type: 'font' },
      { key: 'size', label: 'size pt', type: 'range', min: 3, max: 96, step: 0.5, default: 12 },
      { key: 'leading', label: 'leading', type: 'range', min: 0.7, max: 2.5, step: 0.05, default: 1.2 },
      { key: 'tracking', label: 'tracking', type: 'range', min: -0.1, max: 0.5, step: 0.01, default: 0 },
      { key: 'align', label: 'align', type: 'select', options: ['left', 'center', 'right', 'justify'] },
      { key: 'valign', label: 'vertical', type: 'select', options: ['top', 'middle', 'bottom'] },
      { key: 'color', label: 'color', type: 'color', default: '#000000' },
      { key: 'bg', label: 'background', type: 'color', nullable: true, default: 'transparent' },
      { key: 'pad', label: 'padding mm', type: 'range', min: 0, max: 10, step: 0.5, default: 0 },
      { key: 'bold', label: 'bold', type: 'checkbox' },
      { key: 'italic', label: 'italic', type: 'checkbox' },
      { key: 'upper', label: 'UPPERCASE', type: 'checkbox' },
    ],
  });

  // paste or drop plain text onto the page → new text box
  zine.addDropHandler((dt, at) => {
    const text = dt.getData('text/plain');
    if (!text || dt.files?.length) return false;
    zine.add('text', { at, props: { text: text.slice(0, 5000), font: 'Comic Code', size: 11 } });
    return true;
  });
}
