// Tests what makes the app installable and able to open without internet.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';

const at = path => new URL('../public/' + path, import.meta.url);
const text = path => readFileSync(at(path), 'utf8');

test('sw.js keeps every file of the app, so nothing is missing without internet', () => {
  const files = readdirSync(at('.'), {recursive: true, withFileTypes: true}).filter(f => f.isFile())
    .map(f => (f.parentPath.replaceAll('\\', '/').split('/public')[1].replace(/^\//, '') + '/' + f.name).replace(/^\//, '')).filter(f => f !== 'sw.js').sort();
  assert.deepEqual(JSON.parse(text('sw.js').match(/^const FILES = (\[.*\]);$/m)[1]), files);
});
test('the version in sw.js changes when a file changes', async () => {
  const {version} = await import('../tools/stamp.js');
  const files = [['a.js', Buffer.from('1')], ['b.js', Buffer.from('2')]];
  assert.equal(version(files), version(files));
  assert.notEqual(version(files), version([['a.js', Buffer.from('1')], ['b.js', Buffer.from('3')]]));
  assert.notEqual(version(files), version([['a.js', Buffer.from('1')], ['c.js', Buffer.from('2')]]));
});
test('the manifest has what Edge and Android need to install the app', () => {
  const m = JSON.parse(text('manifest.webmanifest'));
  assert.deepEqual([m.start_url, m.scope, m.display], ['/', '/', 'standalone']);
  assert.ok(m.name && m.short_name && m.theme_color && m.background_color);
  assert.deepEqual(m.icons.map(i => i.sizes + ' ' + (i.purpose || 'any')), ['192x192 any', '512x512 any', '512x512 maskable']);
  for (const {src, sizes} of m.icons) {
    const png = readFileSync(at(src));
    assert.equal(png.toString('latin1', 1, 4), 'PNG');
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes);
  }
  assert.match(text('index.html'), /<link rel="manifest" href="manifest\.webmanifest">/);
});
