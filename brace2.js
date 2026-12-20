const fs = require('fs');
const lines = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8').split('\n');
let d = 0;
for (let i = 1218; i <= 1342 && i < lines.length; i++) { // lines 1219-1343 (0-indexed 1218-1342)
  const L = lines[i];
  const o = (L.match(/\{/g) || []).length;
  const c = (L.match(/\}/g) || []).length;
  d += o - c;
  console.log((i + 1) + ' d=' + d + ' o=' + o + ' c=' + c + ' | ' + L.trim().slice(0, 70));
}
