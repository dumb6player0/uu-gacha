const fs = require('fs');
const vm = require('vm');
const code = fs.readFileSync('C:\\Projects\\uu-gacha\\script.js', 'utf8');
const names = [
 'escapeHtml','rarityClass','renderCollection','renderPackChances','updatePackDisplay',
 'renderHeader','packCardChance','openPackPoolModal','closePackPoolModal','packArtHtml',
 'renderPackArt','cardArtHtml','editionBadgeHtml','renderCardFront','renderCardBack',
 'makeFlipCard','showToast','defaultGameState','save','init','openPacks'
];
const sandbox = { document: { querySelector: function(){return {}}, querySelectorAll: function(){return []}, createElement: function(){return {}}, addEventListener: function(){}}, window: {}, localStorage: { _s:{}, getItem: function(k){return this._s[k];}, setItem: function(k,v){this._s[k]=String(v);} }, location:{pathname:'/',search:'',hash:''}, history:{replaceState:function(){}}, navigator:{clipboard:{writeText: async function(){}}}, fetch: function(){return Promise.reject(new Error('x'))}, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, console };
vm.createContext(sandbox);
try { vm.runInContext(code, sandbox, {filename:'script.js'}); console.log('RAN OK'); } catch(e){ console.log('THREW at init path: ' + (e.stack&&e.stack.split('\n')[0])); }
const vals = vm.runInContext('[' + names.map(n => 'typeof ' + n).join(',') + ']', sandbox);
names.forEach((n,i) => console.log(String(n).padEnd(24) + ' => ' + vals[i]));
process.exit(0);
