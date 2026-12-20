const fs = require('fs');
const lines = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8').split('\n');
let depth = 0;
let inStr = null; // '"' or "'"
let inTmpl = false;
let lineComment = false;
let blockComment = false;
for (let i = 0; i < lines.length; i++) {
  const L = lines[i];
  for (let j = 0; j < L.length; j++) {
    const c = L[j];
    const n = L[j + 1];
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; j++; } continue; }
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (inStr) { if (c === inStr && L[j-1] !== '\\') inStr = null; continue; }
    if (inTmpl) { if (c === '`' && L[j-1] !== '\\') inTmpl = false; continue; }
    if (c === '"' || c === "'") { inStr = c; continue; }
    if (c === '`') { inTmpl = true; continue; }
    if (c === '/' && n === '/') { lineComment = true; j++; continue; }
    if (c === '/' && n === '*') { blockComment = true; j++; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth < 0) { console.log('NEGATIVE at line ' + (i+1)); depth = 0; } }
  }
}
console.log('Final brace depth: ' + depth);

// Check region around my insertion: lines 1279-1363 (1-indexed -> 1278-1362)
let region = 0;
let rInStr = null, rTmpl = false, rLC = false, rBC = false;
for (let i = 1278; i < 1363 && i < lines.length; i++) {
  const L = lines[i];
  for (let j = 0; j < L.length; j++) {
    const c = L[j], n = L[j+1];
    if (rBC) { if (c === '*' && n === '/') { rBC = false; j++; } continue; }
    if (rLC) continue;
    if (rInStr) { if (c === rInStr && L[j-1] !== '\\') rInStr = null; continue; }
    if (rTmpl) { if (c === '`' && L[j-1] !== '\\') rTmpl = false; continue; }
    if (c === '"' || c === "'") { rInStr = c; continue; }
    if (c === '`') { rTmpl = true; continue; }
    if (c === '/' && n === '/') { rLC = true; j++; continue; }
    if (c === '/' && n === '*') { rBC = true; j++; continue; }
    if (c === '{') region++;
    if (c === '}') region--;
  }
}
console.log('Region lines 1279-1363 brace delta: ' + region + ' (should be 0 if balanced)');
