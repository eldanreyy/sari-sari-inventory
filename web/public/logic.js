// Names, sizes, prices and suggestions. No page and no database here, so tests/logic.test.js can check it all.
export const SIMILAR = 0.75; // How alike two names must be, from 0 to 1, to ask "Did you mean ...?"
const MAX_NAME = 80; // As long as the name box in the page allows.
const OFF_PRODUCT = 'https://world.openfoodfacts.org/product/';
const SIZE = /(\d+(?:\.\d+)?)\s*(ml|l|liters?|litres?|kg|g|grams?|oz|pcs?)\b/g;
const COMMON_WORDS = new Set(['and', 'the', 'with', 'for', 'of', 'in']); // Sharing one doesn't make two products similar.

// Prices. The selling price is rounded up to a whole peso.
export const num = v => {const n = parseFloat(v); return isFinite(n) ? n : 0};
export const round = n => Math.round((n + Number.EPSILON) * 100) / 100;
export const profit = i => i.mode === 'pct' ? num(i.cost) * num(i.mk) / 100 : num(i.mk);
// Rounding to the centavo first stops tiny calculation errors adding a peso.
export const sell = i => Math.ceil(round(num(i.cost) + profit(i)));

// The name in lowercase with extra spaces removed.
export const nameKey = s => s.trim().replace(/\s+/g, ' ').toLowerCase();

// Lowercase without accents. 3-in-1 and 3 in 1 become 3in1.
const plain = text => text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/\b(\d+)[ -]?in[ -]?(\d+)\b/g, '$1in$2');
// The sizes in a text in one unit, such as 1000ml for 1L.
function sizesIn(text) {
  return new Set([...text.matchAll(SIZE)].map(([, amount, unit]) => {
    const n = Number(amount) * (unit === 'kg' || unit[0] === 'l' ? 1000 : 1);
    return Number(n.toFixed(2)) + ({k: 'g', l: 'ml', m: 'ml'}[unit[0]] || unit[0]);
  }));
}
// The words of a product name, and its sizes, so 1L and 1000 ml are the same.
export function wordsAndSizes(text) {
  text = plain(text);
  return {words: new Set(text.replace(SIZE, ' ').replaceAll("'", '').match(/[a-z0-9]+/g)), sizes: sizesIn(text)};
}

// The product's id in the database. The same name and size always give the same id, so a product can't be there twice.
export function productKey(name) {
  const text = plain(name), size = [...sizesIn(text)].sort().join(' ').replace(/(\d)p\b/g, '$1pcs').replace(/(\d)o\b/g, '$1oz');
  const name_key = (text.replace(SIZE, ' ').replace(/['’]/g, '').match(/[\p{L}\p{N}]+/gu) || []).join(' ');
  return {id: name_key || size ? name_key + '_' + size : undefined, name_key, size};
}

const singular = word => word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word;
const within = (a, b) => [...a].every(x => b.has(x)); // Whether b has everything in a.
const both = (a, b) => new Set([...a, ...b]);
const shared = (a, b) => [...a].filter(x => b.has(x)).length;

// How alike two texts are, from 0 to 1: twice the length of the matching parts, divided by the length of both.
// The same as SequenceMatcher.ratio() in Python.
function ratio(a, b) {
  const matching = (alo, ahi, blo, bhi) => {
    let at = alo, bt = blo, size = 0, before = {};
    for (let i = alo; i < ahi; i++) {
      const now = {};
      for (let j = blo; j < bhi; j++) if (a[i] === b[j]) {
        const k = now[j] = (before[j - 1] || 0) + 1;
        if (k > size) {at = i - k + 1; bt = j - k + 1; size = k}
      }
      before = now;
    }
    return size && size + matching(alo, at, blo, bt) + matching(at + size, ahi, bt + size, bhi);
  };
  return a.length + b.length ? 2 * matching(0, a.length, 0, b.length) / (a.length + b.length) : 1;
}

// How alike two names are, from 0 to 1. Capitals, spaces and the order of words don't count.
export function likeness(a, b) {
  a = nameKey(a).split(' '); b = nameKey(b).split(' ');
  const [short, long] = [a.join(''), b.join('')].sort((x, y) => x.length - y.length);
  // One name is the other with something added, such as a size.
  if (within(a, new Set(b)) || within(b, new Set(a)) || short.length >= 4 && long.includes(short)) return 1;
  return Math.max(ratio(a.join(' '), b.join(' ')), ratio(a.toSorted().join(' '), b.toSorted().join(' ')));
}
// The ids of up to 5 items with a name like this one, best first.
export const similarItems = (name, items) => items.map(({id, name: other}) => [likeness(name, other), id])
  .filter(([score]) => score >= SIMILAR).sort((a, b) => b[0] - a[0]).slice(0, 5).map(([, id]) => id);

// How well a typed word fits a word of a product name, from 0 to 3. It may be unfinished or misspelled.
export function wordMatch(typed, word) {
  if (typed === word) return 3;
  if (word.startsWith(typed)) return 2;
  if (typed.length >= 3 && word.includes(typed)) return 1;
  // A wrong digit means another product or size, not a typing mistake.
  if (typed.length < 4 || /\d/.test(typed + word)) return 0;
  return Number([word, word.slice(0, typed.length)].some(other => ratio(typed, other) >= SIMILAR));
}

// Compares two lists by their first difference.
function compare(a, b) {
  for (const [i, x] of a.entries()) if (x !== b[i]) return x < b[i] ? -1 : 1;
  return 0;
}

// Suggestions from the store's own items ({id, name, category}), for the name of a new one being typed:
// up to 5 that may be the same product, best first, the most likely category,
// and the ones of the same size with a similar name, to compare prices with.
export function suggestItems(name, items) {
  const key = nameKey(name), {words, sizes} = wordsAndSizes(name), joined = key.replaceAll(' ', '');
  const main = found => new Set([...found].map(singular).filter(word => !COMMON_WORDS.has(word)));
  const mine = main(words), same = [], categories = new Map(), priced = [];
  for (const item of items) {
    const itemKey = nameKey(item.name), other = wordsAndSizes(item.name);
    if (!sizes.size || !other.sizes.size || shared(sizes, other.sizes)) {
      const parts = [...both(other.words, itemKey.match(/[\p{L}\p{N}]+/gu) || [])];
      const fits = [...words].map(word => Math.max(0, ...parts.map(part => wordMatch(word, part))));
      let score = 0;
      if (fits.every(Boolean) && (words.size || sizes.size)) score = 1 + fits.reduce((sum, fit) => sum + fit, 0) / Math.max(fits.length, 1);
      else if (other.words.size && within(other.words, words) || joined.length > 3 && itemKey.replaceAll(' ', '').includes(joined)) score = 1;
      if (score) same.push([Number(itemKey !== key), -score, other.words.size, itemKey, item.id]);
    }
    const theirs = main(other.words), common = shared(mine, theirs);
    if (common && item.category) {
      if (!categories.has(common)) categories.set(common, new Map());
      const counts = categories.get(common);
      counts.set(item.category, (counts.get(item.category) || 0) + 1);
    }
    if (common && sizes.size === other.sizes.size && within(sizes, other.sizes) && common * 2 >= Math.min(mine.size, theirs.size)) priced.push(item.id);
  }
  // Only the items that share the most words count.
  const counts = categories.size ? [...categories.get(Math.max(...categories.keys()))] : [];
  const cat = counts.reduce((best, entry) => entry[1] > best[1] ? entry : best, ['', 0])[0];
  return {items: same.sort(compare).slice(0, 5).map(entry => entry[4]), cat, priced};
}

// The Open Food Facts list: products sold in the Philippines that have a photo.
// tools/make_off_products.py writes the rows, [code, name, brands, quantity, photo, small photo], to off-products.json.
export const readList = rows => rows.map(([code, product, brands, quantity, url, small]) => {
  const title = wordsAndSizes(product), brand = wordsAndSizes(brands).words;
  return {code, product, brands, quantity, url, small, title: title.words, brand, about: both(title.words, brand),
    titleSizes: title.sizes, sizes: both(title.sizes, wordsAndSizes(quantity).sizes)};
});

// Whether a name can only be this product: the same words apart from the brand, and the same size.
const clear = ({words, sizes}, p) => p.title.size > 0 && within(words, p.about) && within(p.title, both(words, p.brand)) && within(sizes, p.sizes);
export const isClear = (name, product, brands, quantity) => clear(wordsAndSizes(name), readList([['', product, brands, quantity, '', '']])[0]);

// Search the list. Returns up to this many products, best first. typing means the last word may be unfinished.
export function searchList(list, name, limit = 5, typing = false) {
  name = name.trim();
  let last = new Set();
  if (typing) {
    // A single letter or an unfinished size, such as "29" or "290m", would only hide good matches.
    const end = name.toLowerCase().match(/\s+(\d+(\.\d*)?\s*[a-z]{0,2}|[\p{L}\p{N}_])$/u);
    if (end && !sizesIn(end[0]).size) name = name.slice(0, end.index);
    last = wordsAndSizes(name.split(/\s+/).at(-1)).words;
  }
  const typed = wordsAndSizes(name), {words, sizes} = typed;
  // Without a last "s", "Lays" finds "Lay's" and "sardines" finds "sardine".
  // Short words must match whole, or "me" would find "meat".
  const stems = [...words].map(word => {const stem = singular(word); return {word, stem, start: stem.length > 2 || last.has(word)}});
  const found = [];
  for (const p of list) {
    const about = [...p.about];
    const matched = stems.filter(({word, stem, start}) => p.about.has(word) || start && about.some(other => other.startsWith(stem))).length;
    if (matched * 2 <= words.size) continue;
    // Tropicana is also by Pepsi, so the brand alone counts for less than the name.
    const inTitle = stems.some(({word, stem}) => p.title.has(word) || p.title.has(stem));
    // Many products have no size, so one without is better than one with a different size.
    const fits = !sizes.size || !p.sizes.size ? 1 : within(sizes, p.sizes) ? 2 : 0;
    const extra = [...p.title].filter(word => !words.has(word)).length;
    found.push([-Number(clear(typed, p)), -matched, -Number(inTitle), -fits, extra, p]);
  }
  return found.sort((a, b) => compare(a.slice(0, 5), b.slice(0, 5))).slice(0, limit).map(entry => entry[5]);
}

// What the page needs to show a product of the list as a photo to choose.
const photo = (name, p) => ({
  url: p.url, small: p.small, source: OFF_PRODUCT + p.code, name: p.product || p.brands || 'No name',
  about: [p.brands, p.quantity].filter(Boolean).join(' · '), clear: clear(wordsAndSizes(name), p),
});
export const findPhotos = (list, name) => searchList(list, name).map(p => photo(name, p));
// Up to 5 products while a name is typed, each with the name to fill in. The list often has a product more than once.
export function suggestPhotos(list, name) {
  const found = new Map();
  for (const p of searchList(list, name, 25, true)) {
    const fill = fillName(p.product, p.brands, p.quantity), key = nameKey(fill);
    if (p.product.trim() && !found.has(key)) found.set(key, {...photo(name, p), fill});
  }
  return [...found.values()].slice(0, 5);
}

// The name to fill in for an Open Food Facts product: the brand, name and size, such as Century Tuna 180g.
export function fillName(product, brands, quantity) {
  const {words, sizes} = wordsAndSizes(product), brand = brands.split(',')[0].trim(), brandWords = wordsAndSizes(brand).words;
  if (!shared(words, brandWords) && [...brandWords].some(word => word.length > 1)) product = brand + ' ' + product;
  let size = '';
  quantity = quantity.toLowerCase();
  // A pack such as 12 x 15 ml, or a number like 1,5 L, has no size that is sure to be right.
  if (!sizes.size && !/\d,\d|x\s*\d|\dx\b/.test(quantity)) {
    const found = [...quantity.matchAll(SIZE)];
    // The metric size, if there is also one in ounces or pieces.
    const best = found.find(([, , unit]) => !'op'.includes(unit[0])) || found[0];
    if (best) size = ' ' + best[1] + ({l: 'L', p: 'pcs', g: 'g'}[best[2][0]] || best[2]);
  }
  product = product.trim().replace(/\s+/g, ' ');
  const room = MAX_NAME - size.length;
  if (product.length > room) {
    const cut = product.slice(0, room + 1);
    product = cut.slice(0, Math.max(0, cut.lastIndexOf(' '))) || product.slice(0, room);
  }
  return product + size;
}

// Sales from a file. The database would refuse a wrong one, together with everything sent with it.
const amount = n => Number.isFinite(n) && n >= 0;
const isText = (s, longest) => typeof s === 'string' && s.trim() !== '' && s.length <= longest;
export function readSale({id, item, name, qty, price, cost, sold}) {
  if (!/^[\w-]{1,100}$/.test(id) || !isText(item, 200) || item.includes('/') || !isText(name, 200) || !Number.isInteger(qty) || qty < 1
    || !amount(price) || !amount(cost) || !Number.isSafeInteger(sold) || sold <= 0) throw new Error('A sale of "' + name + '" has a wrong value.');
  return {id, item, name, qty, price, cost, sold};
}

// What to compare before and after an import.
export function countStore(items, sales) {
  const add = (list, value) => list.reduce((sum, x) => sum + value(x), 0);
  return {products: items.length, stock: Math.round(add(items, it => it.qty) * 1000) / 1000, pictures: items.filter(it => it.img).length,
    sales: sales.length, sold: add(sales, s => s.qty), total: round(add(sales, s => s.qty * s.price)), profit: round(add(sales, s => s.qty * (s.price - s.cost)))};
}
export const sameCounts = (a, b) => Object.keys(a).every(key => Math.abs(a[key] - b[key]) < .015); // Adding in another order can differ by a centavo.

// Check a file from tools/export_inventory.py and prepare it: items as [id, item] pairs and sales with the new ids, the counts of
// the old store, the counts to expect after importing, and the names of old products that become one.
export function planImport(file) {
  if (file?.format !== 'sarisari-export' || !Array.isArray(file.items) || !Array.isArray(file.sales)) throw new Error('That file is not an export from the older app.');
  const items = new Map(), ids = new Map(), names = new Map();
  for (const [old, it] of file.items) {
    const {id} = productKey(String(it.name)), good = isText(it.name, 200) && typeof it.cat === 'string' && amount(it.qty) && amount(it.cost)
      && ['pct', 'php'].includes(it.mode) && Number.isFinite(it.mk);
    if (!good) throw new Error('"' + String(it.name).slice(0, 80) + '" has a wrong value.');
    if (!id) throw new Error('"' + it.name + '" needs a name with letters or numbers. Rename it in the older app, then export again.');
    ids.set(old, id);
    names.set(id, [...names.get(id) || [], it.name]);
    const same = items.get(id), src = it.img && it.src.startsWith(OFF_PRODUCT) ? it.src : '';
    if (!same) items.set(id, {...it, cat: it.cat.slice(0, 100), src});
    else {
      // The first one keeps its name and prices. Its picture is only replaced if it has none.
      same.qty += it.qty;
      if (!same.img) Object.assign(same, {img: it.img, src});
    }
  }
  const sales = file.sales.map(readSale);
  const before = countStore(file.items.map(([, it]) => it), sales);
  if (!file.counts || !sameCounts(before, file.counts)) throw new Error('That file is incomplete. Export it again.');
  return {items: [...items], before, after: countStore([...items.values()], sales), combined: [...names.values()].filter(list => list.length > 1),
    sales: sales.map(s => ({...s, item: ids.get(s.item) || productKey(s.name).id || 'deleted'}))};
}
