const fs = require('fs');
const lines = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8').split('\n');
let d = 0;
let inStr = null, inTmpl = false, lc = false, bc = false;
const funcs = [];
for (let i = 0; i < lines.length; i++) {
  const L = lines[i];
  for (let j = 0; j < L.length; j++) {
    const c = L[j], n = L[j+1];
    if (bc) { if (c === '*' && n === '/') { bc = false; j++; } continue; }
    if (lc) continue;
    if (inStr) { if (c === inStr && L[j-1] !== '\\') inStr = null; continue; }
    if (inTmpl) { if (c === '`' && L[j-1] !== '\\') inTmpl = false; continue; }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '`') { inTmpl = true; continue; }
    if (c === '/' && n === '/') { lc = true; continue; }
    if (c === '/' && n === '*') { bc = true; j++; continue; }
    if (c === '{') d++;
    if (c === '}') d--;
  }
  const m = L.match(/^\s*function\s+([A-Za-z_$][\w$]*)\s*\(/);
  if (m) funcs.push({ line: i + 1, name: m[1], depth: d });
}
console.log('=== ALL function declarations with their brace-depth (0=top-level) ===');
funcs.forEach(f => console.log(String(f.line).padStart(5) + ' depth=' + String(f.depth).padStart(3) + ' ' + f.name));
console.log('=== functions NOT at depth 0 (nested) ===');
funcs.filter(f => f.depth !== 0).forEach(f => console.log(String(f.line).padStart(5) + ' depth=' + f.depth + ' ' + f.name));
console.log('total functions:', funcs.length, 'nested:', funcs.filter(f => f.depth !== 0).length);
console.log('final depth:', d);
