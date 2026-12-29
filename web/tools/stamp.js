// Writes the list of files and a version into public/sw.js, so every device notices a change and has all files offline.
// Runs by itself before each start, test and deploy.
import {createHash} from 'node:crypto';
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join, relative} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export function version(files) {
  const hash = createHash('sha256');
  for (const [name, data] of files) hash.update(name + '\0' + data.length + '\0').update(data);
  return hash.digest('hex').slice(0, 12);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = fileURLToPath(new URL('../public', import.meta.url)), sw = join(folder, 'sw.js'), code = readFileSync(sw, 'utf8');
  if (process.argv.includes('--deploy') && (await import('../public/firebase-config.js')).firebaseConfig === null) {
    console.error('public/firebase-config.js is not filled in yet, so the app would not work online. Nothing was deployed.');
    process.exit(1);
  }
  const names = readdirSync(folder, {recursive: true, withFileTypes: true}).filter(f => f.isFile())
    .map(f => relative(folder, join(f.parentPath, f.name)).replaceAll('\\', '/')).filter(name => name !== 'sw.js').sort();
  // The code of sw.js counts too, without the two lines this writes.
  const bare = code.replace(/^const VERSION = .*$/m, '').replace(/^const FILES = .*$/m, '');
  const stamp = version([...names.map(name => [name, readFileSync(join(folder, name))]), ['sw.js', Buffer.from(bare)]]);
  const next = code.replace(/^const VERSION = .*$/m, `const VERSION = '${stamp}';`).replace(/^const FILES = .*$/m, () => `const FILES = ${JSON.stringify(names)};`);
  if (next !== code) writeFileSync(sw, next);
}
