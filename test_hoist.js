const vm = require('vm');
const code = `
function updatePackDisplay() {
  renderPackArt('x');
}
function renderPackArt(pack) { console.log('rendered', pack); }
function init() { updatePackDisplay(); }
init();
console.log('DONE');
`;
const sandbox = { console };
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
