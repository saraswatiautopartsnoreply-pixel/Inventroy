// Generate screen-only dark variants for the existing component styles.
// Run after changing hard-coded colors in styles.css or modern.css.
const fs = require('node:fs');
const postcss = require('postcss');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = postcss.root();
const screen = postcss.atRule({ name: 'media', params: 'screen' });
output.append(screen);
const hexPattern = /#([\da-f]{8}|[\da-f]{6}|[\da-f]{4}|[\da-f]{3})(?![\da-f])/gi;
function darkColor(hex, kind) {
  const full = hex.length <= 4 ? [...hex].map(c => c + c).join('') : hex;
  const rgb = [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16));
  const alpha = full.slice(6);
  const light = (rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722) / 255;
  const spread = Math.max(...rgb) - Math.min(...rgb);
  let next;
  if (kind === 'text') {
    if (light > .83) next = rgb;
    else if (spread > 45) {
      const target = light < .48 ? .78 : .84;
      next = rgb.map(c => Math.round(c + (255 - c) * (target - light) / (1 - light)));
    } else {
      const v = Math.round(178 + (1 - light) * 55);
      next = [v - 5, v, Math.min(255, v + 9)];
    }
  } else if (kind === 'border') {
    if (light < .3 && spread > 65) next = rgb;
    else next = rgb.map(c => Math.round(39 + c * .19));
  } else if (light > .66) {
    next = rgb.map(c => Math.round(15 + c * .105));
  } else if (spread > 65 && light > .23) {
    next = rgb; // Keep strong action colors.
  } else if (light > .32) {
    next = rgb.map(c => Math.round(19 + c * .19));
  } else {
    next = rgb;
  }
  return '#' + next.map(c => Math.max(0, Math.min(255, c)).toString(16).padStart(2, '0')).join('') + alpha;
}
function copyRules(input, target) {
  for (const node of input.nodes || []) {
    if (node.type === 'atrule' && node.name === 'media' && !/print/i.test(node.params)) {
      const media = postcss.atRule({ name: node.name, params: node.params });
      copyRules(node, media);
      if (media.nodes?.length) target.append(media);
    } else if (node.type === 'rule' && !node.selector.includes(':root')) {
      const decls = [];
      for (const decl of node.nodes) {
        if (decl.type !== 'decl' || !/#([\da-f]{3,8})/i.test(decl.value)) continue;
        const prop = decl.prop.toLowerCase();
        const kind = prop === 'color' ? 'text' : /^(border|outline)/.test(prop) ? 'border' : /^background/.test(prop) ? 'background' : null;
        if (!kind) continue;
        const value = decl.value.replace(hexPattern, (_, hex) => darkColor(hex, kind));
        if (value !== decl.value) decls.push(decl.clone({ value }));
      }
      if (!decls.length) continue;
      const selector = node.selectors.map(s => ':where(html[data-theme="dark"]) ' + s.trim()).join(', ');
      target.append(postcss.rule({ selector, nodes: decls }));
    }
  }
}
for (const file of ['styles.css', 'modern.css']) {
  copyRules(postcss.parse(fs.readFileSync(path.join(root, 'src', file), 'utf8')), screen);
}
fs.writeFileSync(path.join(root, 'src', 'theme-colors.css'), output.toString());
