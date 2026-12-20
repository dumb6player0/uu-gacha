const vm = require('vm');
const sandbox = {};
const code = `
function topEarly() { return bottomLate(); }
const mid = 42;
function bottomLate() { return 999; }
function init() { return topEarly(); }
init();
`;
vm.createContext(sandbox);
try { const r = vm.runInContext(code, sandbox); console.log('init result:', r); } catch(e){ console.log('THREW:', e.message); }
console.log('bottomLate typeof:', vm.runInContext('typeof bottomLate', sandbox));
console.log('topEarly typeof:', vm.runInContext('typeof topEarly', sandbox));
console.log('sandbox keys:', Object.keys(sandbox));
