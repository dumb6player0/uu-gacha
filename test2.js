const vm = require('vm');
const sandbox = {};
const code = `
function first() { second(); }
function second() { console.log('second ok'); }
const x = 1;
function third() { fourth(); }
function fourth() { console.log('fourth ok'); }
function init() { first(); third(); }
init();
`;
vm.createContext(sandbox);
try { vm.runInContext(code, sandbox); console.log('RAN OK'); } catch(e){ console.log('THREW: '+e); }
try {
  const p = vm.runInContext('({first: typeof first, second: typeof second, third: typeof third, fourth: typeof fourth})', sandbox);
  console.log('PROBE ' + JSON.stringify(p));
} catch(pe){ console.log('PROBE_ERR '+pe); }
