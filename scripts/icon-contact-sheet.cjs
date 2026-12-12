'use strict';

const { Resvg } = require('@resvg/resvg-js');

// Each pair uses the actual output PNG, including ICO frame bytes. Nearest-neighbour
// magnification is only for inspection, so individual antialiased pixels stay visible.
module.exports = function contactSheet(groups) {
  const panel = 6784;
  const width = panel * 2;
  const rows = [
    [['tray-light.ico'], ['tray-dark.ico'], ['Mark / light'], ['Mark / dark']],
    [['icon.ico'], ['Square44x44Logo']],
    [['Target sizes', 0, 15, 'Square44x44Logo   /   target size   /   plain and unplated']],
    [['StoreLogo'], ['Wide310x150Logo', 0, 2]],
    [['Square150x150Logo', 0, 4], ['Partner Center', 0, 1]],
    [['Square150x150Logo', 4], ['icon.png']],
    [['Wide310x150Logo', 2, 4]],
    [['Wide310x150Logo', 4]],
    [['Partner Center', 1]]
  ];
  const scales = [100, 125, 150, 200, 400];
  let content = '';
  let height;
  for (const [offset, background, ink] of [[0, '#F3F3F3', '#022F63'], [panel, '#202020', '#FFFFFF']]) {
    const text = (x, y, value, size) =>
      `<text x="${x}" y="${y}" fill="${ink}" font-size="${size}" font-weight="600">${value}</text>`;
    let body = text(48, 66, 'Bug Pocket    /    ' + background + '    /    1× and 4×', 48);
    body += text(48, 115, 'View at 100% for native pixels. Base logos match scale-100.', 28);
    let y = 158;
    for (const row of rows) {
      let x = 48;
      let tallest = 0;
      body += `<rect x="48" y="${y}" width="${panel - 96}" height="2" fill="${ink}" opacity=".25"/>`;
      for (const [key, start = 0, end, label = key] of row) {
        body += text(x, y + 43, label, 31);
        for (const [index, image] of groups[key].slice(start, end).entries()) {
          const { width: w, height: h, png } = image;
          const pixels = w === h ? w + ' px' : w + ' × ' + h;
          const suffix = key.endsWith('Logo') ? '   /   ' + scales[start + index] + '%' : '';
          body += text(x, y + 79, pixels + suffix, 22);
          for (const zoom of [1, 4]) {
            const left = zoom === 1 ? x : x + w + 16;
            const top = y + 100 + Math.floor((4 - zoom) * h / 2);
            body += `<image x="${left}" y="${top}" width="${w * zoom}" height="${h * zoom}"
              image-rendering="optimizeSpeed" xlink:href="data:image/png;base64,${png.toString('base64')}"/>`;
          }
          x += 5 * w + 48;
          tallest = Math.max(tallest, h * 4);
        }
        x += 48;
      }
      if (x - 80 > panel) throw new Error('Contact sheet row exceeds panel width');
      y += tallest + 139;
    }
    height = y;
    content += `<g transform="translate(${offset} 0)">
      <rect width="${panel}" height="${height}" fill="${background}"/>${body}</g>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="${width}" height="${height}" font-family="Segoe UI">${content}</svg>`;
  return new Resvg(svg, { imageRendering: 1, font: { defaultFontFamily: 'Arial' } }).render().asPng();
};
