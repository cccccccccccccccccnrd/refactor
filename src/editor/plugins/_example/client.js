// Example plugin (client side). Copy the folder:  cp -r plugins/_example plugins/stamp
// It will load immediately in every connected browser.
// the plugin's name is its folder name
const NAME = new URL(import.meta.url).pathname.split('/')[2];

export default function (zine) {
  // 1) A new element type: a rubber stamp with the date/time it was placed.
  zine.registerElement('stamp', {
    label: 'Stamp',
    icon: '✺',
    create: () => ({
      w: 34,
      h: 14,
      rot: -8,
      props: { label: '40C3', when: new Date().toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }), color: '#d40000' },
    }),
    render(node, el) {
      const p = el.props;
      node.replaceChildren(zine.h('b', p.label), zine.h('small', p.when));
      Object.assign(node.style, {
        border: `0.7mm solid ${p.color}`,
        borderRadius: '2mm',
        color: p.color,
        display: 'grid',
        placeItems: 'center',
        alignContent: 'center',
        font: "11pt 'Archivo Black', sans-serif",
        lineHeight: '1',
        mixBlendMode: 'multiply',
      });
    },
    fields: [
      { key: 'label', label: 'label', type: 'text' },
      { key: 'when', label: 'date', type: 'text' },
      { key: 'color', label: 'ink', type: 'color' },
    ],
  });

  // 2) A toolbar button that does something with the current page.
  zine.addTool({
    label: 'Stats',
    title: 'Ask the server how busy this zine is',
    run: async () => {
      const stats = await fetch(`/api/p/${NAME}/stats`).then((r) => r.json()).catch(() => null);
      zine.toast(stats ? `${stats.ops} edits since the plugin loaded` : 'stats route not available');
    },
  });

  // 3) Events: 'op', 'select', 'page', 'peers', 'inspector', 'ready', 'plugin:<name>'
  zine.on('select', (el) => el && console.log('[example] selected', el.type, el.id));
}
