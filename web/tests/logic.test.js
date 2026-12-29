// Tests public/logic.js. golden.json holds the answers of server.py, which this logic was moved from.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as logic from '../public/logic.js';

const golden = JSON.parse(readFileSync(new URL('golden.json', import.meta.url), 'utf8'));
const same = (name, ask) => test(name + ' answers the same as server.py', () => {
  for (const row of golden[name]) assert.deepEqual(ask(...row), row.slice(ask.length), JSON.stringify(row));
});
same('wordsAndSizes', name => {const {words, sizes} = logic.wordsAndSizes(name); return [[...words].sort(), [...sizes].sort()]});
same('likeness', (a, b) => [logic.likeness(a, b)]);
same('wordMatch', (a, b) => [logic.wordMatch(a, b)]);
same('fillName', (product, brands, quantity) => [logic.fillName(product, brands, quantity)]);
same('isClear', (name, product, brands, quantity) => [logic.isClear(name, product, brands, quantity)]);
same('suggestItems', name => {const r = logic.suggestItems(name, golden.items); return [r.items, r.cat, r.priced]});

// The product id
const id = name => logic.productKey(name).id;
test('the id is the name without its size, then the size in one unit', () => {
  assert.deepEqual(logic.productKey('Coke 290ml'), {id: 'coke_290ml', name_key: 'coke', size: '290ml'});
  assert.deepEqual(logic.productKey('Hany'), {id: 'hany_', name_key: 'hany', size: ''});
});
test('the same product typed another way gets the same id', () => {
  for (const names of [['Coke 290ml', ' coke  290 ML', 'Coke (290ml)', '290ml Coke'], ['Pepsi (1L)', 'pepsi 1000 ml', 'Pepsi 1 liter'],
    ["Lay's 50g", 'Lays 50 grams'], ['Nescafé 3-in-1', 'nescafe 3 in 1'], ['7-Up', '7 up'], ['Egg 1pc', 'egg 1 pcs']])
    assert.equal(new Set(names.map(id)).size, 1, names + ' gave ' + names.map(id));
});
test('different products get different ids', () => {
  const names = ['Coke 290ml', 'Coke 1L', 'Coke', 'Coke Zero 290ml', 'Rice 1kg', 'Rice 1L', 'Egg 12pcs', 'Egg 1pc'];
  assert.equal(new Set(names.map(id)).size, names.length);
});
test('an id is always safe to use in Firestore, and a name without letters or numbers has none', () => {
  for (const name of ['w/ milk', '..', '__a__', 'Ñora / 5g', '牛奶 1L']) assert.doesNotMatch(id(name) ?? '', /\/|^\.\.?$|^__.*__$/);
  assert.equal(id('牛奶 1L'), '牛奶_1000ml');
  assert.equal(id('!!!'), undefined);
});

// Prices, moved from app.js
test('the selling price is rounded up to a whole peso', () => {
  assert.equal(logic.sell({cost: 15, mode: 'pct', mk: 20}), 18);
  assert.equal(logic.sell({cost: 11, mode: 'pct', mk: 20}), 14);
  assert.equal(logic.sell({cost: 14, mode: 'php', mk: 3}), 17);
});

// Searching the Open Food Facts list
const PHOTO = 'https://images.openfoodfacts.org/images/products/1/front.jpg';
const find = (name, products, ...more) =>
  logic.searchList(logic.readList(products.map((p, n) => [String(n + 1), p[0], p[1] || '', p[2] || '', PHOTO, PHOTO])), name, ...more).map(p => p.product);
test('sizes are ranked: the same, then unknown, then different', () =>
  assert.deepEqual(logic.searchList(logic.readList([['1', 'Coke', '', '1 L', PHOTO, PHOTO], ['2', 'Coke', '', '', PHOTO, PHOTO], ['3', 'Coke', '', '290 ml', PHOTO, PHOTO]]), 'Coke 290ml').map(p => p.code), ['3', '2', '1']));
test('the closest name comes first, and a match in the name beats one in the brand', () => {
  assert.equal(find('Pancit Canton', [['Pancit Canton Extra Hot Chili'], ['Pancit Canton']])[0], 'Pancit Canton');
  assert.equal(find('pepsi', [['Tropicana', 'Pepsi'], ['Pepsi Max', 'Pepsi']])[0], 'Pepsi Max');
});
test('at most five are found, and half the name is not enough', () => {
  assert.equal(find('tuna', [...'abcdefg'].map(x => ['Tuna ' + x])).length, 5);
  assert.deepEqual(find('Argentina Corned Beef Loaf', [['Corned Beef']]), []);
  assert.equal(find('Argentina Corned Beef', [['Corned Beef']]).length, 1);
});
test('apostrophes, accents and plurals do not matter', () => {
  assert.equal(find('Lays', [["Lay's"]]).length, 1);
  assert.equal(find('sardines', [['Sardine']]).length, 1);
  assert.equal(find('nescafe', [['Nescafé']]).length, 1);
});
test('products are found while the last word or size is unfinished', () => {
  for (const name of ['co', 'cok', 'coke 2', 'coke 290', 'coke 290m', 'coke 290ml'])
    assert.deepEqual(find(name, [['Coke', 'Coca-Cola', '290 ml']], 25, true), ['Coke'], name);
});
test('suggestions fill in the brand and size, and list each product once', () => {
  const list = logic.readList([['1', 'Tuna', 'Century', '180 g', PHOTO, PHOTO], ['2', 'TUNA', 'Century', '180g', PHOTO, PHOTO]]);
  assert.deepEqual(logic.suggestPhotos(list, 'tuna'), [{url: PHOTO, small: PHOTO, source: 'https://world.openfoodfacts.org/product/1',
    name: 'Tuna', about: 'Century · 180 g', clear: true, fill: 'Century Tuna 180g'}]);
});

// Importing a file from tools/export_inventory.py
const oldItem = (name, more) => ({name, cat: '', qty: 1, cost: 10, mode: 'pct', mk: 20, created: 1, img: '', src: '', ...more});
const oldSale = (id, item, name, more) => ({id, item, name, qty: 1, price: 12, cost: 10, sold: 1766900000000, ...more});
function exported(items, sales = []) {
  return {format: 'sarisari-export', items, sales, counts: logic.countStore(items.map(([, it]) => it), sales)};
}
test('an import plans the products by their new ids, and sales point to them', () => {
  const plan = logic.planImport(exported([['a', oldItem('Coke 290ml')], ['b', oldItem('Hany')]], [oldSale('s1', 'b', 'Hany old name')]));
  assert.deepEqual(plan.items.map(([id]) => id), ['coke_290ml', 'hany_']);
  assert.equal(plan.sales[0].item, 'hany_');
  assert.deepEqual([plan.combined, plan.after], [[], plan.before]);
});
test('two old products that are the same become one, and are listed', () => {
  const plan = logic.planImport(exported([['a', oldItem('Pepsi (1L)', {qty: 5})], ['b', oldItem('pepsi 1000 ml', {qty: 2, cost: 99, img: '/9j/x', src: 'https://world.openfoodfacts.org/product/1'})]],
    [oldSale('s1', 'a', 'Pepsi (1L)'), oldSale('s2', 'b', 'pepsi 1000 ml')]));
  assert.equal(plan.items.length, 1);
  const [[id, it]] = plan.items;
  assert.deepEqual([id, it.name, it.qty, it.cost, it.img, it.src], ['pepsi_1000ml', 'Pepsi (1L)', 7, 10, '/9j/x', 'https://world.openfoodfacts.org/product/1']);
  assert.deepEqual(plan.combined, [['Pepsi (1L)', 'pepsi 1000 ml']]);
  assert.deepEqual(plan.sales.map(s => s.item), ['pepsi_1000ml', 'pepsi_1000ml']);
  assert.deepEqual([plan.before.products, plan.after.products, plan.before.stock, plan.after.stock], [2, 1, 7, 7]);
});
test('a sale of a deleted product keeps its name', () =>
  assert.equal(logic.planImport(exported([], [oldSale('s1', 'gone', 'Old Candy')])).sales[0].item, 'old candy_'));
test('an import counts everything', () =>
  assert.deepEqual(logic.countStore([oldItem('A', {qty: 2.5, img: 'x'}), oldItem('B')], [oldSale('s', 'a', 'A', {qty: 3})]),
    {products: 2, stock: 3.5, pictures: 1, sales: 1, sold: 3, total: 36, profit: 6}));
test('a file that is not an export, is incomplete or has a wrong value is refused', () => {
  const good = () => exported([['a', oldItem('Coke')]], [oldSale('s1', 'a', 'Coke')]);
  assert.throws(() => logic.planImport([]), /not an export/);
  assert.throws(() => logic.planImport({items: [], sales: []}), /not an export/);
  const cut = good(); cut.sales = [];
  assert.throws(() => logic.planImport(cut), /incomplete/);
  assert.throws(() => logic.planImport(exported([['a', oldItem('!!!')]])), /"!!!" needs a name with letters or numbers/);
  for (const wrong of [{qty: -1}, {cost: 'x'}, {mode: 'usd'}, {mk: null}, {name: 'x'.repeat(201)}])
    assert.throws(() => logic.planImport({...good(), items: [['a', oldItem('Coke', wrong)]]}), /wrong value/, JSON.stringify(wrong));
  for (const wrong of [{qty: 0}, {price: -1}, {sold: 'x'}, {id: 'a/b'}, {name: ''}])
    assert.throws(() => logic.planImport({...good(), sales: [oldSale('s1', 'a', 'Coke', wrong)]}), /wrong value/, JSON.stringify(wrong));
});
