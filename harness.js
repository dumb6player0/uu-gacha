// Harness: run game script.js in a vm with fake DOM to catch boot-time exceptions.
const fs = require('fs');
const vm = require('vm');

function makeEl() {
  return {
    style: {},
    dataset: {},
    className: '',
    disabled: false,
    value: '',
    innerHTML: '',
    textContent: '',
    addEventListener() {},
    removeEventListener() {},
    appendChild() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    setAttribute() {},
    getAttribute() { return null; },
    focus() {},
    files: null,
    classList: {
      add() {}, remove() {}, toggle() {}, contains() { return false; },
    },
  };
}

const code = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8');

const documentStub = {
  querySelector: () => makeEl(),
  querySelectorAll: () => [],
  createElement: () => makeEl(),
  addEventListener() {},
};

const sandbox = {
  document: documentStub,
  window: { addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false }) },
  localStorage: {
    _s: {},
    getItem(k) { return Object.prototype.hasOwnProperty.call(this._s, k) ? this._s[k] : null; },
    setItem(k, v) { this._s[k] = String(v); },
    removeItem(k) { delete this._s[k]; },
  },
  location: { pathname: '/', search: '', hash: '' },
  history: { replaceState() {} },
  navigator: { clipboard: { writeText: async () => {} } },
  fetch: () => Promise.reject(new Error('no network')),
  setTimeout, clearTimeout, setInterval, clearInterval,
  AbortController, console,
};

try {
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'script.js' });
  console.log('BOOT_COMPLETED_NO_THROW');
} catch (e) {
  console.log('BOOT_THREW: ' + (e && e.stack ? e.stack.split('\n').slice(0, 8).join('\n') : e));
}
process.exit(0);
