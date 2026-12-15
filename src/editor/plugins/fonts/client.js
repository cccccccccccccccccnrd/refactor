// Fonts available in the text inspector. To add a font: drop a .woff or .woff2 into files/,
// add an @font-face to style.css and a registerFont() line here.
export default function (zine) {
  zine.registerFont('Grotesk', "'Space Grotesk', sans-serif");
  zine.registerFont('Serif', "'IBM Plex Serif', serif");
  zine.registerFont('Mono', "'IBM Plex Mono', monospace");
  zine.registerFont('Headline', "'Bebas Neue', sans-serif");
  zine.registerFont('Black', "'Archivo Black', sans-serif");
  for (const name of ['IBM BIOS', 'IBM VGA', 'IBM CGA Thin', 'Amstrad PC', 'HP 100LX', 'Cordata PPC']) {
    zine.registerFont(name, `'${name}', monospace`);
  }
}
