// Tests the whole app in Microsoft Edge, on two devices, with the emulator. Run with: npm test
// The steps build on each other, like a day in the store.
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openEdge, sleep, until} from './edge.js';

const URL_ = 'http://127.0.0.1:5005/', ROOT = 'http://127.0.0.1:8089/v1/projects/demo-sarisari/databases/(default)/documents';
const ADMIN = {headers: {Authorization: 'Bearer owner'}};
let DATA; // Where the store of olive@example.com is.
let edge, pc, phone, folder;

// Reads what is really saved, past the rules.
const value = v => {
  const [type, x] = Object.entries(v)[0];
  return type === 'mapValue' ? fields(x) : type === 'integerValue' ? Number(x) : type === 'nullValue' ? null : x;
};
const fields = d => Object.fromEntries(Object.entries(d.fields || {}).map(([k, v]) => [k, value(v)]));
async function saved(part) {
  const all = new Map();
  for (let page = ''; page !== undefined;) {
    const r = await (await fetch(`${DATA}/${part}?pageSize=300&pageToken=${encodeURIComponent(page)}`, {headers: {Authorization: 'Bearer owner'}})).json();
    for (const d of r.documents || []) all.set(decodeURIComponent(d.name.split('/').pop()), fields(d));
    page = r.nextPageToken;
  }
  return all;
}
const stock = async id => (await saved('products')).get(id)?.stock;
const changes = async type => [...(await saved('changes')).values()].filter(c => c.type === type);

const signIn = (page, email) => page.run(async email => {
  const {auth} = await import('/store.js'), {signInWithCredential, GoogleAuthProvider} = await import('/vendor/firebase-auth.js');
  await signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({sub: email, email, email_verified: true})));
}, email);
// Makes a new account in the emulator's sign-in window.
async function fillPopup(run) {
  // Clicked until the form shows, because the window's own script may still be loading.
  await until(() => run(`document.getElementById('add-account-button').click(), !!document.getElementById('autogen-button').offsetParent`), 'the form');
  await run(`document.getElementById('autogen-button').click()`);
  await until(() => run(`!document.getElementById('sign-in').disabled`), 'the filled-in form');
  await run(`document.getElementById('sign-in').click()`);
}
const isOpen = (page, id) => page.run(id => $(id).open, id);
const tab = (page, name) => page.run(name => document.querySelector(`[data-tab=${name}]`).click(), name);
// The row of a product in the Inventory tab, as text.
const row = (page, name) => page.run(name => [...document.querySelectorAll('#list .row')].find(r => r.querySelector('.item').textContent.includes(name))?.innerText.replace(/\s+/g, ' '), name);
const shownStock = (page, name) => page.run(name => {
  const r = [...document.querySelectorAll('#list .row')].find(r => r.querySelector('.item').textContent.endsWith(name));
  return r && Number(r.children[2].querySelector('span').textContent);
}, name);
const inRow = (page, name, button) => page.run((name, button) => {
  const r = [...document.querySelectorAll('#list .row')].find(r => r.querySelector('.item').textContent.endsWith(name));
  [...r.querySelectorAll('button')].find(b => b.textContent === button).click();
}, name, button);
async function add(...details) {await fill(...details); await submit(details[0], 'add')}
const submit = (page, form) => page.run(form => $(form).requestSubmit(), form);
async function fill(page, name, qty, cost, cat = '') {
  await tab(page, 'inventory');
  await page.type('stockSearch', name);
  await page.run(() => {if ($('newProduct').hidden) throw new Error('New product is not shown'); $('newProduct').click()});
  await page.type('name', name); await page.type('cat', cat); await page.type('qty', qty); await page.type('cost', cost);
}
async function rename(page, from, to) {
  await inRow(page, from, 'Edit');
  await page.type('eName', to);
  await submit(page, 'editForm');
}
async function sell(page, name, qty) {
  await page.click('addSale');
  await page.type('saleSearch', name);
  await page.run((name, qty) => {
    const n = [...document.querySelectorAll('#saleList .pick')].find(r => r.querySelector('b').textContent === name).querySelector('input');
    n.value = qty; n.dispatchEvent(new Event('input', {bubbles: true}));
  }, name, qty);
  await page.click('saleOk');
}

before(async () => {
  await fetch(ROOT.replace('/v1/', '/emulator/v1/'), {method: 'DELETE'});
  for (const name of ['olive', 'eddie', 'flora']) await fetch(`${ROOT}/allowed/${name}@example.com`, {...ADMIN, method: 'PATCH', body: '{"fields":{}}'});
  folder = mkdtempSync(join(tmpdir(), 'sarisari-test-'));
  edge = await openEdge();
  [pc, phone] = await Promise.all([edge.device(URL_), edge.device(URL_, 390)]);
});
after(async () => {await edge?.close(); rmSync(folder, {recursive: true, force: true})});

test('the app asks to sign in, and shows nothing else', async () => {
  await until(async () => (await pc.text('welcomeGo')) === 'Sign in with Google', 'the sign-in button');
  assert.deepEqual(await pc.run(() => ['tabs', 'home', 'inventory', 'summary', 'settings'].filter(id => !$(id).hidden)), []);
});
test('she creates her store, and it opens on her other device', async () => {
  await signIn(pc, 'olive@example.com');
  await until(async () => (await pc.text('welcomeGo')) === 'Create store', 'the create button');
  await pc.type('newStore', 'Olive Store');
  await pc.click('welcomeGo');
  await until(() => pc.run(() => !$('home').hidden), 'the home tab');
  DATA = `${ROOT}/stores/${(await (await fetch(ROOT + '/stores', ADMIN)).json()).documents[0].name.split('/').pop()}`;
  await signIn(phone, 'olive@example.com');
  await until(async () => (await phone.text('storeTitle')) === 'Olive Store', 'the store name');
});
test('someone who signs in with the button but is not allowed gets no store, and can sign out', async () => {
  const other = await edge.device(URL_);
  await until(async () => (await other.text('welcomeGo')) === 'Sign in with Google', 'the sign-in button');
  await other.click('welcomeGo');
  const inPopup = await other.popup('/emulator/auth/handler');
  await fillPopup(inPopup);
  await until(async () => /cannot have a store yet/.test(await other.text('welcomeTitle')), 'the message');
  assert.match(await other.text('welcomeText'), /\S+@\S+/);
  await other.click('welcomeOut');
  await until(async () => (await other.text('welcomeGo')) === 'Sign in with Google', 'the sign-in button');
});
test('a new product shows on both devices, with a record of who added it', async () => {
  await add(pc, 'Coke 290ml', 10, 15, 'Drinks');
  await until(async () => (await shownStock(phone, 'Coke 290ml')) === 10, 'the phone');
  assert.match(await row(phone, 'Coke 290ml'), /₱18/);
  const p = (await saved('products')).get('coke_290ml');
  assert.deepEqual([p.name, p.price, p.category], ['Coke 290ml', 18, 'Drinks']);
  const [change] = await changes('add');
  assert.deepEqual([change.email, change.stock_change], ['olive@example.com', 10]);
});
test('the same product typed another way is not added again', async () => {
  await add(phone, 'coke (290 ML)', 5, 15);
  assert.match(await phone.text('stockNote'), /Not added as new: Coke 290ml is already/);
  assert.equal((await saved('products')).size, 1);
  await phone.run(() => document.querySelector('#stockList button').click());
  await until(async () => (await shownStock(pc, 'Coke 290ml')) === 15, 'the added stock on the PC');
  assert.equal((await changes('restock'))[0].stock_change, 5);
});
test('a similar name asks "Did you mean ...?" first', async () => {
  await add(pc, 'Coke Zero 290ml', 4, 16);
  assert.equal(await isOpen(pc, 'similar'), true);
  assert.match(await pc.text('similarTitle'), /Did you mean Coke 290ml\?/);
  assert.equal((await saved('products')).size, 1);
  await pc.click('similarNew');
  await until(async () => (await shownStock(phone, 'Coke Zero 290ml')) === 4, 'the phone');
});
test('a sale lowers the stock and shows in the totals of the other device', async () => {
  await sell(pc, 'Coke 290ml', 2);
  await until(async () => (await shownStock(phone, 'Coke 290ml')) === 13 && (await phone.run(() => $('tTotal').textContent)) === '₱36.00', 'the phone');
  assert.equal(await phone.run(() => $('tProfit').textContent), '₱6.00');
  const [s] = [...(await saved('sales')).values()];
  assert.deepEqual([s.product_id, s.qty, s.price, s.total, s.profit, s.undone], ['coke_290ml', 2, 18, 36, 6, false]);
});
test('more than the stock shown cannot be sold', async () => {
  await sell(pc, 'Coke Zero 290ml', 5);
  assert.equal(await isOpen(pc, 'sale'), true);
  await pc.click('saleCancel');
  assert.equal(await stock('coke zero_290ml'), 4);
});
test('sales made without internet are sent later, and sales on both devices count', async () => {
  await phone.offline(true);
  await sell(phone, 'Coke 290ml', 3);
  await until(async () => (await shownStock(phone, 'Coke 290ml')) === 10, 'the phone');
  await until(() => phone.run(() => !$('sync').hidden), 'the message that there is no internet');
  await sell(pc, 'Coke 290ml', 1);
  await until(async () => (await stock('coke_290ml')) === 12, 'the sale on the PC');
  await phone.offline(false);
  await until(async () => (await shownStock(pc, 'Coke 290ml')) === 9 && (await shownStock(phone, 'Coke 290ml')) === 9, 'both devices', 30000);
  await until(() => phone.run(() => $('sync').hidden), 'the message to go away');
});
test('a number being typed stays when another device changes the stock', async () => {
  await tab(phone, 'inventory');
  await phone.type('stockSearch', 'Coke 290');
  await phone.run(() => {const n = document.querySelector('#stockList input'); n.focus(); n.value = 7});
  await sell(pc, 'Coke 290ml', 1);
  await until(() => phone.run(() => /^8 in stock/.test(document.querySelector('#stockList small').textContent)), 'the new stock');
  assert.deepEqual(await phone.run(() => [document.querySelector('#stockList input').value, document.activeElement.type]), ['7', 'number']);
});
test('editing saves only what changed, so a sale made meanwhile still counts', async () => {
  await tab(phone, 'inventory');
  await inRow(phone, 'Coke 290ml', 'Edit');
  await phone.type('eQty', 20); // It showed 8, so this adds 12.
  await sell(pc, 'Coke 290ml', 1);
  await until(async () => (await shownStock(phone, 'Coke 290ml')) === 7, 'the sale');
  await phone.type('eCost', 16);
  await phone.run(() => $('editForm').requestSubmit());
  await until(async () => (await stock('coke_290ml')) === 19, 'the edit');
  const [edit] = await changes('edit');
  assert.deepEqual([edit.before, edit.after, edit.stock_change], [{cost: 15, price: 18}, {cost: 16, price: 20}, 12]);
  assert.equal(await isOpen(phone, 'edit'), false);
});
test('a sale can be undone once, from any device', async () => {
  await tab(pc, 'summary');
  await until(() => pc.run(() => !!document.querySelector('.sales-card.now:enabled')), 'the card of today');
  await pc.run(() => document.querySelector('.sales-card.now').click());
  await until(() => isOpen(pc, 'period'), 'the details');
  const count = () => pc.run(() => $('pSales').rows.length);
  assert.equal(await count(), 5);
  await pc.run(() => {const b = $('pSales').querySelector('button'); b.click(); b.click()}); // The newest sale: 1 Coke.
  await until(async () => (await count()) === 4 && (await stock('coke_290ml')) === 20, 'the undo');
  await pc.click('periodClose');
});
test('monthly totals are added up, and a month opens', async () => {
  await pc.run(() => document.querySelector('[data-view=month]').click());
  await until(() => pc.run(() => /₱126\.00/.test(document.querySelector('.sales-card.now')?.innerText)), 'the total of this month');
  await pc.run(() => document.querySelector('.sales-card.now').click());
  await until(() => isOpen(pc, 'period'), 'the details');
  assert.match(await pc.text('pList'), /Coke 290ml/);
  await pc.click('periodClose');
});
test('renaming keeps the stock, and its past sales', async () => {
  await tab(pc, 'inventory');
  await inRow(pc, 'Coke 290ml', 'Edit');
  await pc.type('eName', 'Coca-Cola 290ml');
  await pc.run(() => $('editForm').requestSubmit());
  await until(async () => (await shownStock(phone, 'Coca-Cola 290ml')) === 20, 'the new name on the phone');
  const products = await saved('products');
  assert.deepEqual([products.get('coke_290ml').moved_to, products.get('coke_290ml').stock], ['coca cola_290ml', 0]);
  assert.equal(await shownStock(phone, 'Coke 290ml'), undefined);
});
test('a name that is taken is refused', async () => {
  await inRow(pc, 'Coca-Cola 290ml', 'Edit');
  await pc.type('eName', 'COKE zero 290 ml');
  await pc.run(() => $('editForm').requestSubmit());
  assert.match(await pc.text('editError'), /already in the inventory/);
  await pc.click('editCancel');
});
test('an offline sale of a product that was merged meanwhile lowers the stock of the kept one', async () => {
  await tab(phone, 'home');
  await phone.offline(true);
  await sell(phone, 'Coke Zero 290ml', 1);
  await tab(pc, 'inventory');
  await pc.click('openMerge');
  await pc.run(() => {
    for (const [id, v] of [['mergeA', 'coca cola_290ml'], ['mergeB', 'coke zero_290ml']]) {$(id).value = v; $(id).dispatchEvent(new Event('change'))}
    document.querySelector('#mergeKeep input').click();
    $('mergeForm').requestSubmit();
  });
  await until(async () => (await shownStock(pc, 'Coca-Cola 290ml')) === 24, 'the merge');
  await phone.offline(false);
  await until(async () => (await stock('coca cola_290ml')) === 23 && (await stock('coke zero_290ml')) === 0, 'the late sale', 30000);
  await sleep(500); // Long enough for the other device to move it again, if it would.
  assert.equal(await stock('coca cola_290ml'), 23);
});
test('stock can go below zero when both devices sell the last ones, and asks for a count', async () => {
  await add(pc, 'Hany', 1, 5);
  await until(async () => (await shownStock(phone, 'Hany')) === 1, 'the phone');
  await phone.offline(true);
  await sell(phone, 'Hany', 1); await sell(pc, 'Hany', 1);
  await until(async () => (await stock('hany_')) === 0, 'the sale on the PC');
  await phone.offline(false);
  await until(async () => (await shownStock(pc, 'Hany')) === -1, 'the stock below zero', 30000);
  assert.match(await pc.run(() => $('low').textContent), /HanyCount again \(-1\)/);
});
test('a deleted product goes away everywhere, and can be added again with only its new stock', async () => {
  await tab(pc, 'inventory');
  await inRow(pc, 'Hany', 'Delete'); await inRow(pc, 'Hany', 'Confirm');
  await until(async () => (await shownStock(phone, 'Hany')) === undefined, 'the phone');
  await add(phone, 'HANY', 6, 5);
  await until(async () => (await shownStock(pc, 'HANY')) === 6, 'the PC');
  assert.equal(await stock('hany_'), 6);
});
test('the same product added on both devices without internet stays one, with both stocks', async () => {
  await Promise.all([pc.offline(true), phone.offline(true)]);
  await add(pc, 'Bear Brand 33g', 10, 11); await add(phone, 'bear brand 33 g', 5, 12);
  await Promise.all([pc.offline(false), phone.offline(false)]);
  await until(async () => (await stock('bear brand_33g')) === 15, 'both stocks', 30000);
});
test('suggestions show while a name is typed', async () => {
  await tab(pc, 'inventory');
  await pc.type('stockSearch', 'coca xyz');
  await pc.click('newProduct');
  await pc.type('name', 'coca');
  await until(() => pc.run(() => /Already in your store[\s\S]*Coca-Cola 290ml[\s\S]*From Open Food Facts/.test($('suggest').innerText)), 'the suggestions');
  assert.equal(await pc.run(() => $('cat').value), 'Drinks');
});
test('a picture is shrunk to under 50 KB and shows on the other device', async () => {
  const png = await pc.run(() => {
    const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = c.height = 1200;
    const d = g.createImageData(1200, 1200); for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 255; // Hard to shrink.
    g.putImageData(d, 0, 0); return c.toDataURL('image/png').split(',')[1];
  });
  writeFileSync(join(folder, 'picture.png'), Buffer.from(png, 'base64'));
  await inRow(pc, 'HANY', 'Edit');
  await pc.run(() => {HTMLInputElement.prototype.click = new Proxy(HTMLInputElement.prototype.click, {apply: (f, el, a) => el.type === 'file' ? 0 : Reflect.apply(f, el, a)}); $('ePickFile').click()});
  await pc.chooseFile('photoFile', join(folder, 'picture.png'));
  await until(() => phone.run(() => [...document.querySelectorAll('#list img')].some(i => i.naturalWidth > 0)), 'the picture on the phone');
  assert.ok((await saved('products')).get('hany_').image.length < 50 * 1024);
  await pc.click('editCancel');
});
test('a backup from the older app loads, and the same names become one', async () => {
  const item = (name, qty) => ({name, cat: 'Noodles', qty, cost: 14, mode: 'php', mk: 3, created: 1, img: 'abc.jpg', src: null});
  writeFileSync(join(folder, 'backup.json'), JSON.stringify([['a', item('Lucky Me Pancit Canton', 40)], ['b', item('lucky me  pancit canton', 2)], ['c', item('Hany', 9)]]));
  await pc.chooseFile('file', join(folder, 'backup.json'));
  await until(async () => (await shownStock(phone, 'Pancit Canton')) === 42 && (await shownStock(phone, 'Hany')) === 9, 'the phone');
  assert.ok((await saved('products')).get('hany_').image, 'the picture is kept');
});
test('a sale of many products is one sale', async () => {
  writeFileSync(join(folder, 'many.json'), JSON.stringify([...Array(60)].map((_, n) => ['m' + n, {name: 'Many ' + n, qty: 5, cost: 1, mode: 'pct', mk: 20}])));
  await pc.chooseFile('file', join(folder, 'many.json'));
  await until(async () => (await shownStock(phone, 'Many 59')) === 5, 'the products');
  await phone.click('addSale');
  await phone.type('saleSearch', 'many');
  await phone.run(() => {for (const n of document.querySelectorAll('#saleList .pick input')) {n.value = 1; n.dispatchEvent(new Event('input', {bubbles: true}))} $('saleOk').click()});
  await until(async () => [...(await saved('products')).values()].filter(p => p.name.startsWith('Many') && p.stock === 4).length === 60, 'all 60');
  assert.equal(await phone.text('status'), '');
});
// Duplicates
test('the same product added on both devices at the same moment is one product, with both stocks', async () => {
  await Promise.all([fill(pc, 'Piattos 40g', 3, 10), fill(phone, 'piattos 40 G', 4, 10)]);
  await Promise.all([submit(pc, 'add'), submit(phone, 'add')]);
  await until(async () => (await stock('piattos_40g')) === 7, 'both stocks');
  for (const page of [pc, phone]) await until(() => page.run(() => [...document.querySelectorAll('#list .item')].filter(i => /piattos/i.test(i.textContent)).length === 1), 'one row');
});
test('a late offline add does not wipe the picture of the product', async () => {
  await phone.offline(true);
  await add(pc, 'Skyflakes 25g', 3, 6);
  await until(async () => (await shownStock(pc, 'Skyflakes 25g')) === 3, 'the PC');
  await pc.run(async () => (await import('/store.js')).setImage('skyflakes_25g', '/9j/test'));
  await until(async () => (await saved('products')).get('skyflakes_25g')?.image === '/9j/test', 'the picture');
  await add(phone, 'SkyFlakes 25g', 2, 6);
  await phone.offline(false);
  await until(async () => (await stock('skyflakes_25g')) === 5, 'both stocks', 30000);
  assert.equal((await saved('products')).get('skyflakes_25g').image, '/9j/test');
});
test('a product added on another device while "Did you mean ...?" is open is not overwritten', async () => {
  await add(pc, 'Coca-Cola Light 290ml', 8, 50);
  assert.equal(await isOpen(pc, 'similar'), true);
  await add(phone, 'Coca-Cola Light 290ml', 2, 15);
  await phone.click('similarNew');
  await until(async () => (await shownStock(pc, 'Coca-Cola Light 290ml')) === 2, 'the PC');
  await pc.click('similarNew');
  assert.match(await pc.text('stockNote'), /already in the inventory/);
  await sleep(500);
  const p = (await saved('products')).get('coca cola light_290ml');
  assert.deepEqual([p.stock, p.cost], [2, 15]);
});
test('two products renamed to the same name at the same moment do not become one', async () => {
  await Promise.all([rename(pc, 'Many 1', 'Same 5g'), rename(phone, 'Many 2', 'same 5 g')]);
  const errors = await until(async () => {
    const texts = await Promise.all([pc, phone].map(async page => await isOpen(page, 'edit') ? page.text('editError') : 'saved'));
    return texts.every(Boolean) && texts;
  }, 'both answers', 20000);
  assert.equal(errors.filter(e => e === 'saved').length, 1, errors.join());
  assert.equal(errors.filter(e => /already in the inventory/.test(e)).length, 1, errors.join());
  for (const page of [pc, phone]) if (await isOpen(page, 'edit')) await page.click('editCancel');
  assert.equal(await stock('same_5g'), 4);
});
test('a product can be renamed and given its old name back', async () => {
  await rename(pc, 'Many 3', 'Much 3');
  await until(async () => (await shownStock(pc, 'Much 3')) === 4, 'the new name');
  await rename(pc, 'Much 3', 'Many 3');
  await until(async () => (await shownStock(phone, 'Many 3')) === 4 && (await shownStock(phone, 'Much 3')) === undefined, 'the old name');
});

// Backup
test('a backup has the products and the sales, and brings back what is missing, once', async () => {
  await pc.run(() => {window.files = []; const make = URL.createObjectURL; URL.createObjectURL = blob => {window.files.push(blob); return make(blob)}; $('export').click()});
  const text = await until(() => pc.run(async () => window.files[0]?.text()), 'the file');
  // Saved in the temporary folder of the tests, not in the Downloads folder of whoever runs them.
  await until(() => readdirSync(edge.downloads).some(f => /^sari-sari-backup-.*\.json$/.test(f) && readFileSync(join(edge.downloads, f), 'utf8') === text), 'the saved file');
  const backup = JSON.parse(text), sales = await saved('sales'), kept = [...sales].filter(([, s]) => !s.undone);
  assert.equal(backup.sales.length, kept.length);
  assert.equal(backup.items.length, [...(await saved('products')).values()].filter(p => !p.deleted).length);
  const [id, lost] = kept.find(([, s]) => s.name === 'Many 9');
  assert.equal(backup.sales.find(s => s.id === id).total, undefined); // Only what can't be calculated.
  assert.ok((await fetch(`${DATA}/sales/${id}`, {method: 'DELETE', headers: {Authorization: 'Bearer owner'}})).ok);
  writeFileSync(join(folder, 'full.json'), text);
  const before = await saved('products');
  for (let n = 0; n < 2; n++) { // The second time changes nothing.
    await pc.chooseFile('file', join(folder, 'full.json'));
    await until(async () => (await saved('sales')).has(id), 'the sale');
    await sleep(700);
  }
  const back = await saved('sales');
  assert.equal(back.size, sales.size);
  for (const key of ['product_id', 'name', 'qty', 'price', 'cost', 'total', 'profit', 'sold_at']) assert.equal(back.get(id)[key], lost[key], key);
  assert.deepEqual(new Map([...await saved('products')].map(([id, p]) => [id, p.stock])), new Map([...before].map(([id, p]) => [id, p.stock])));
  assert.equal(await pc.text('status'), '');
});
test('a backup is refused without internet, instead of being incomplete', async () => {
  await pc.offline(true);
  await pc.run(() => {window.files = []; $('export').click()});
  await until(async () => /needs the internet/.test(await pc.text('status')), 'the message', 20000);
  assert.equal(await pc.run(() => window.files.length), 0);
  await pc.offline(false);
});
test('a file with a wrong sale is refused as a whole', async () => {
  const items = [['x', {name: 'Never added', qty: 1, cost: 1, mode: 'pct', mk: 1}]];
  for (const wrong of [{qty: 0}, {qty: 1.5}, {price: -1}, {sold: 'x'}, {id: 'a/b'}, {name: ''}]) {
    writeFileSync(join(folder, 'wrong.json'), JSON.stringify({items, sales: [{id: 's', item: 'x_', name: 'X', qty: 1, price: 1, cost: 1, sold: 1, ...wrong}]}));
    await pc.run(() => {$('status').textContent = ''});
    await pc.chooseFile('file', join(folder, 'wrong.json'));
    await until(async () => /not a valid backup/.test(await pc.text('status')), 'the message for ' + JSON.stringify(wrong));
  }
  assert.equal((await saved('products')).has('never added_'), false);
});
// Accounts
let eddie;
const title = page => page.run(() => $('welcome').hidden ? '' : $('welcomeTitle').innerText);
const names = page => page.run(() => [...document.querySelectorAll('#list .item')].map(i => i.textContent).join());
test('another account has its own store, with its own products, stock and sales', async () => {
  eddie = await edge.device(URL_);
  await signIn(eddie, 'eddie@example.com');
  await until(async () => (await eddie.text('welcomeGo')) === 'Create store', 'the create button');
  await eddie.type('newStore', 'Eddie Store'); await eddie.click('welcomeGo');
  await until(() => eddie.run(() => !$('home').hidden), 'the store');
  assert.equal(await names(eddie), '');
  const before = await stock('piattos_40g');
  await add(eddie, 'Piattos 40g', 50, 9);
  await until(async () => (await shownStock(eddie, 'Piattos 40g')) === 50, 'the product');
  await sell(eddie, 'Piattos 40g', 5);
  await until(async () => (await shownStock(eddie, 'Piattos 40g')) === 45, 'the sale');
  await until(async () => (await eddie.run(() => $('tQty').textContent)) === '5', 'the total of today');
  await sleep(500);
  assert.equal(await stock('piattos_40g'), before);
  assert.equal(await pc.text('storeTitle'), 'Olive Store');
});
const copies = page => page.run(async () => (await indexedDB.databases()).filter(d => /firestore/.test(d.name)).length);
test('signing out waits until every change is sent, and then forgets the store', async () => {
  await eddie.offline(true);
  await sell(eddie, 'Piattos 40g', 1);
  await tab(eddie, 'settings');
  await eddie.click('signOut');
  await until(async () => /not sent yet/.test(await eddie.text('status')), 'the warning');
  await eddie.offline(false);
  await until(() => eddie.run(() => $('sync').hidden), 'the internet', 30000);
  await until(async () => {await eddie.click('signOut'); await sleep(500); return (await title(eddie)) === 'Welcome'}, 'the sign-in screen', 20000);
  assert.equal(await copies(eddie), 0);
});
test('two accounts can use the same browser, and each sees only its own store', async () => {
  await signIn(eddie, 'olive@example.com');
  await until(async () => /Many 5/.test(await names(eddie)), 'the store of olive');
  await tab(eddie, 'settings'); await eddie.click('signOut');
  await until(async () => (await title(eddie)) === 'Welcome', 'the sign-in screen');
  await signIn(eddie, 'eddie@example.com');
  await until(async () => /^[^,]*Piattos 40g$/.test(await names(eddie)), 'the store of eddie');
  assert.equal(await shownStock(eddie, 'Piattos 40g'), 44);
  assert.equal(await eddie.text('storeTitle'), 'Eddie Store');
});
test('signing out in one tab signs out the other, and both can sign in again', async () => {
  const other = await edge.device(URL_, 1100, false, eddie);
  await until(async () => /Piattos/.test(await names(other)), 'the second tab');
  await tab(eddie, 'settings'); await eddie.click('signOut');
  for (const page of [eddie, other]) await until(async () => (await title(page)) === 'Welcome', 'the sign-in screen');
  await sleep(1000);
  await signIn(other, 'eddie@example.com');
  for (const page of [eddie, other]) await until(async () => /Piattos/.test(await names(page)) && (await title(page)) === '', 'the store');
  await sell(other, 'Piattos 40g', 1);
  await until(async () => (await shownStock(eddie, 'Piattos 40g')) === 43, 'the sale in the first tab');
});
// Import from the .exe version, with the real export script
test('the old store is imported once, and the counts match', async () => {
  const old = join(folder, 'old'), file = join(folder, 'export.json'), here = name => fileURLToPath(new URL(name, import.meta.url));
  mkdirSync(old);
  execFileSync('python', ['-B', here('old_store.py'), old]);
  const said = execFileSync('python', ['-B', here('../tools/export_inventory.py'), join(old, 'inventory.db'), file], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit']});
  assert.match(said, /Products +5/);
  const flora = await edge.device(URL_);
  await signIn(flora, 'flora@example.com');
  await until(async () => (await flora.text('welcomeGo')) === 'Create store', 'the create button');
  await flora.click('welcomeGo');
  await until(() => flora.run(() => !$('home').hidden), 'the store');
  await tab(flora, 'settings');
  await flora.chooseFile('importFile', join(folder, 'wrong.json'));
  await until(async () => /not an export/.test(await flora.text('importNote')), 'the message');
  const table = () => flora.run(() => [...$('importRows').rows].map(r => [...r.cells].map(c => c.textContent).join('|')));
  await flora.chooseFile('importFile', file);
  await until(async () => (await table()).length === 7, 'the counts');
  assert.deepEqual((await table()).slice(0, 2), ['Products|5|', 'Pieces in stock|38.5|']);
  assert.match(await flora.text('importSame'), /Pepsi \(1L\), pepsi 1000 ml/);
  await flora.click('importGo');
  await until(async () => /Everything arrived/.test(await flora.text('importNote')), 'the import', 20000);
  assert.deepEqual(await table(), ['Products|5|4 ✓', 'Pieces in stock|38.5|38.5 ✓', 'Products with a picture|2|2 ✓', 'Sales|3|3 ✓',
    'Pieces sold|14|14 ✓', 'Sales total|₱95.00|₱95.00 ✓', 'Profit|₱19.00|₱19.00 ✓']);
  await tab(flora, 'inventory');
  assert.equal(await shownStock(flora, 'Pepsi (1L)'), 7);
  assert.equal(await shownStock(flora, 'Coke 290ml'), 24); // Imported sales don't lower it again.
  // Once: after a restart too.
  await flora.open(URL_);
  await until(() => flora.run(() => !$('home').hidden), 'the store');
  await tab(flora, 'settings');
  assert.equal(await flora.run(() => $('importPick').hidden), true);
  assert.match(await flora.text('importNote'), /was imported on/);
  assert.match(await flora.run(async () => (await import('/store.js')).importStore([], []).then(() => 'done', e => e.message)), /already|empty/);
});
test('a store that already has products cannot import', async () => {
  await tab(pc, 'settings');
  assert.equal(await pc.run(() => $('importPick').hidden), true);
  assert.match(await pc.text('importNote'), /only works in an empty store/);
});
test('on a phone, signing in happens in the same window', async () => {
  const android = await edge.device(URL_, 390, true);
  await until(async () => (await android.text('welcomeGo')) === 'Sign in with Google', 'the sign-in button');
  await android.click('welcomeGo');
  await until(() => android.run(() => location.pathname === '/emulator/auth/handler' && document.readyState === 'complete'), 'the sign-in page');
  await fillPopup(expression => android.run(`() => (${expression})`));
  await until(async () => /cannot have a store yet/.test(await title(android)), 'the app', 20000);
});
// Without internet
test('the app opens without internet, sells, closes and opens again, and sends the sales later', async () => {
  await until(() => phone.run(async () => !!(await navigator.serviceWorker?.getRegistration())?.active), 'the copy of the app');
  const before = await stock('many 7_');
  await phone.offline(true);
  for (let n = 1; n <= 2; n++) {
    await phone.open(URL_);
    await until(() => phone.run(() => !$('home').hidden), 'the store', 20000);
    assert.equal(await phone.text('storeTitle'), 'Olive Store');
    await sell(phone, 'Many 7', 1);
    await until(async () => (await shownStock(phone, 'Many 7')) === before - n, 'the sale');
    await sleep(300); // Time to write it to this device.
  }
  await tab(phone, 'inventory');
  await phone.type('stockSearch', 'nescafe xyz'); await phone.click('newProduct'); await phone.type('name', 'nescafe');
  await until(() => phone.run(() => /From Open Food Facts/.test($('suggest').innerText)), 'the suggestions');
  assert.equal(await stock('many 7_'), before);
  await phone.offline(false);
  await until(async () => (await stock('many 7_')) === before - 2, 'both sales', 40000);
});
test('the copy of the app leaves signing in and the database alone', async () => {
  const kept = await pc.run(async () => (await Promise.all((await caches.keys()).map(async k => (await (await caches.open(k)).keys()).map(r => r.url)))).flat());
  assert.ok(kept.length > 8);
  assert.deepEqual(kept.filter(url => !url.startsWith('http://127.0.0.1:5005/') && !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(url)), []);
  assert.deepEqual(kept.filter(url => url.includes('/__/')), []);
});
test('the changes add up to the stock of every product', async () => {
  const sums = new Map();
  for (const c of (await saved('changes')).values()) sums.set(c.product_id, (sums.get(c.product_id) || 0) + c.stock_change);
  for (const [id, p] of await saved('products')) assert.equal(sums.get(id), p.stock,
    id + ' ' + JSON.stringify([...(await saved('changes')).values()].filter(c => c.product_id === id).map(c => [c.type, c.stock_change, c.at])));
});
test('the page has no errors', async () => {
  const network = /ERR_INTERNET_DISCONNECTED|Could not reach Cloud Firestore|WebChannelConnection/; // Expected while offline.
  for (const page of [pc, phone]) assert.deepEqual(page.problems.filter(p => !network.test(p)), []);
});
if (process.env.PICTURES) test('pictures', async () => {
  for (const [name, page] of [['pc', pc], ['phone', phone]]) for (const t of ['home', 'inventory', 'summary', 'settings']) {
    await tab(page, t); await sleep(400);
    writeFileSync(join(process.env.PICTURES, `${name}-${t}.png`), await page.picture());
  }
});
