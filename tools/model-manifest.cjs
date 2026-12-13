// Lists every assets/models/**/*.glb into assets/models/manifest.json (run after exporting models).
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..', 'assets', 'models');
const out = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.glb') && !e.name.startsWith('_')) out.push(path.relative(root, p).replace(/\\/g, '/').replace(/\.glb$/, ''));
  }
})(root);
out.sort();
fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(out, null, 1) + '\n');
console.log(out.length + ' models');
