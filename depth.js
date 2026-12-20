const fs = require('fs');
const lines = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8').split('\n');
let depth = 0;
let inStr = null; let inTmpl = false; let lineComment = false; let blockComment = false;
const out = [];
for (let i = 0; i < lines.length; i++) {
  const L = lines[i];
  let j = 0;
  while (j < L.length) {
    const c = L[j], n = L[j+1];
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; j++; } j++; continue; }
    if (lineComment) { break; }
    if (inStr) { if (c === inStr && L[j-1] !== '\\') inStr = null; j++; continue; }
    if (inTmpl) { if (c === '`' && L[j-1] !== '\\') inTmpl = false; j++; continue; }
    if (c === '"' || c === "'") { inStr = c; j++; continue; }
    if (c === '`') { inTmpl = true; j++; continue; }
    if (c === '/' && n === '/') { lineComment = true; break; }
    if (c === '/' && n === '*') { blockComment = true; j++; continue; }
    if (c === '{') { depth++; j++; continue; }
    if (c === '}') { depth--; j++; continue; }
    if (c === '}') { }
    if (/^\s*function\s/.test(L.slice(j))) {
      // report if at column 0 (top-level)
      if (/^function/.test(L)) {
        out.push((i+1) + ' depth=' + depth + ' ' + L.trim().split('(')[0]);
      }
    }
    j++;
  }
}
console.log(out.join('\n'));
