// Everything that reads or writes the database. The page never talks to Firestore itself.
// Each change is one batch: the change, its stock as an increment, and a record of who did what. Batches made
// without internet wait on this device and are sent later.
import {initializeApp} from './vendor/firebase-app.js';
import {
  connectAuthEmulator, getAuth, getRedirectResult, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signInWithRedirect, signOut,
} from './vendor/firebase-auth.js';
import {
  CACHE_SIZE_UNLIMITED, clearIndexedDbPersistence, collection, connectFirestoreEmulator, doc, getAggregateFromServer, getDocFromServer, getDocs, getDocsFromServer, increment, initializeFirestore,
  onSnapshot, orderBy, persistentLocalCache, persistentMultipleTabManager, query, runTransaction, serverTimestamp, setDoc, sum,
  terminate, Timestamp, updateDoc, waitForPendingWrites, where, writeBatch,
} from './vendor/firebase-firestore.js';
import {firebaseConfig} from './firebase-config.js';
import {countStore, productKey, sell} from './logic.js';

// On this computer the app always uses the emulator, so trying things out can't reach the real store.
const local = ['localhost', '127.0.0.1'].includes(location.hostname);
export const configured = local || !!firebaseConfig;
const app = initializeApp(local ? {projectId: 'demo-sarisari', apiKey: 'fake', authDomain: '127.0.0.1'} : firebaseConfig || {projectId: 'none', apiKey: 'none'});
export const auth = getAuth(app);
const db = initializeFirestore(app, {
  localCache: persistentLocalCache({tabManager: persistentMultipleTabManager(), cacheSizeBytes: CACHE_SIZE_UNLIMITED}),
});
if (local) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', {disableWarnings: true});
  connectFirestoreEmulator(db, '127.0.0.1', 8089);
}

// Each account has its own store, named after its uid. Set when someone signs in.
let STORE, PRODUCTS, SALES, CHANGES;
const OFF_PRODUCT = 'https://world.openfoodfacts.org/product/';
const BATCH = 150; // Products or sales in one batch. Firestore allows 500 writes, and each needs up to 3.
const GONE = 'This product is no longer in the inventory.';

let products = new Map(); // Every product as saved, with the deleted ones.
let handlers; // What the page wants to be told. See start.

// The product an id stands for now. A renamed or merged product points to the one that replaced it.
export function follow(id) {
  for (const seen = new Set(); products.get(id)?.moved_to && !seen.has(id); id = products.get(id).moved_to) seen.add(id);
  return id;
}
const live = id => {const p = products.get(id); return p && !p.deleted ? p : undefined};
const need = id => {const p = live(id); if (!p) throw new Error(GONE); return p};
const tidy = n => Math.round(n * 1000) / 1000; // Many small steps, such as 0.1 kg, would otherwise leave 0.30000000000000004.
const toItem = p => ({name: p.name, cat: p.category, qty: tidy(p.stock), cost: p.cost, mode: p.markup_type, mk: p.markup,
  created: p.created.toMillis(), img: p.image || '', src: p.image_source || ''});
// The details of an item as they are saved, without its stock, id and image.
const details = it => ({name: it.name, category: it.cat || '', cost: it.cost, markup_type: it.mode, markup: it.mk, price: sell(it)});

// Signing in

const provider = new GoogleAuthProvider();
provider.setCustomParameters({prompt: 'select_account'});
// A popup works best on a computer, but phones often block it or open it as a tab, so there the page itself goes to Google and back.
const onPhone = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad/i.test(navigator.userAgent);
export async function signIn() {
  if (onPhone) return signInWithRedirect(auth, provider);
  try {return await signInWithPopup(auth, provider)}
  catch (e) {if (e.code === 'auth/popup-blocked') return signInWithRedirect(auth, provider); throw e}
}
const email = () => auth.currentUser.email.toLowerCase();

let stops = [], creating = false, opened = false; // opened: the store was shown, so this device has a copy of it.
const stopAll = () => {stops.forEach(stop => stop()); stops = []};
// Tells the page about everything that happens:
// state('out' | 'loading' | 'none' | 'stranger' | 'offline' | 'in' | 'error'), store({name, email, imported}), items(Map), online(bool), refused(text)
export function start(all) {
  handlers = all;
  getRedirectResult(auth).catch(e => handlers.refused('You are not signed in: ' + e.message));
  onAuthStateChanged(auth, user => {
    stopAll();
    if (user) {handlers.state('loading'); watchStore(user)}
    else if (opened) forget();
    else handlers.state('out');
  });
}
// The copy on this device belongs to the browser, not to a person. Remove it, so the next one to sign in here can't see it.
let forgetting;
function forget() {
  return forgetting ??= (async () => {
    stopAll();
    handlers.state('loading');
    await terminate(db);
    // This fails while the app is open in another tab. That tab is signed out too, and does the same.
    await clearIndexedDbPersistence(db).catch(() => {});
    location.reload();
  })();
}
export async function leave() {
  // Changes that are not sent yet would be lost with the copy.
  const sent = await Promise.race([waitForPendingWrites(db).then(() => true), new Promise(done => setTimeout(done, 3000))]);
  if (!sent) throw new Error('Some changes are not sent yet. Connect to the internet and try again, so they are not lost.');
  opened = true; // So signing out always ends with forget.
  await signOut(auth);
}
function watchStore(user) {
  STORE = doc(db, 'stores', user.uid);
  [PRODUCTS, SALES, CHANGES] = ['products', 'sales', 'changes'].map(part => collection(STORE, part));
  let begun = false;
  const failed = () => {stopAll(); handlers.state('error')};
  stops.push(onSnapshot(STORE, {includeMetadataChanges: true}, async snap => {
    if (creating) return;
    if (!snap.exists()) {
      if (snap.metadata.fromCache) return handlers.state('offline');
      try {
        const may = (await Promise.all([email(), 'everyone'].map(id => getDocFromServer(doc(db, 'allowed', id))))).some(d => d.exists());
        if (auth.currentUser === user) handlers.state(may ? 'none' : 'stranger');
      } catch (e) {failed()}
      return;
    }
    const {name, imported_at} = snap.data({serverTimestamps: 'estimate'});
    handlers.store({name, email: user.email, imported: imported_at?.toMillis()});
    if (!begun) {begun = opened = true; watchProducts(failed)}
  }, failed));
}
function watchProducts(failed) {
  let ready = false;
  stops.push(onSnapshot(PRODUCTS, {includeMetadataChanges: true}, snap => {
    // An empty copy on this device doesn't mean that the store is empty.
    if (!ready && snap.metadata.fromCache && snap.empty) return handlers.state('offline');
    handlers.online(!snap.metadata.fromCache);
    if (ready && !snap.docChanges().length) return;
    products = new Map(snap.docs.map(d => [d.id, d.data({serverTimestamps: 'estimate'})]));
    handlers.items(new Map([...products].filter(([, p]) => !p.deleted).map(([id, p]) => [id, toItem(p)])));
    if (!ready) {ready = true; handlers.state('in')}
    if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) sweep();
  }, failed));
}
export async function createStore(name) {
  creating = true;
  try {
    await setDoc(STORE, {name, email: email()});
  } finally {
    creating = false;
    stopAll();
    watchStore(auth.currentUser);
  }
}
export const renameStore = name => sent(updateDoc(STORE, {name}));

// Changes

// The change shows at once. The server's answer can take days without internet, so nothing waits for it.
function sent(promise) {
  promise.catch(e => handlers.refused(e.code === 'permission-denied'
    ? 'The last change was not accepted, so it was taken back. Someone may have already made it on another device.'
    : 'The last change could not be saved: ' + e.message));
}
// Add a record of a change to a batch or transaction. before and after hold only what changed.
function record(batch, type, id, name, stock_change, before = null, after = null) {
  batch.set(doc(CHANGES), {type, product_id: id, name, before, after, stock_change, changed_at: Timestamp.now(),
    at: serverTimestamp(), uid: auth.currentUser.uid, email: email()});
}
// Returns the server's answers, for those who want to wait.
function inBatches(list, put, finish) {
  const answers = [];
  for (let n = 0; n < list.length; n += BATCH) {
    const batch = writeBatch(db), part = list.slice(n, n + BATCH);
    for (const one of part) put(batch, one);
    finish?.(batch, part);
    const answer = batch.commit();
    sent(answer);
    answers.push(answer);
  }
  return answers;
}
const inBatch = put => inBatches([0], put);

function putNew(batch, it, type = 'add') {
  const {id, name_key, size} = productKey(it.name), old = products.get(id);
  // Merged, not replaced: if another device adds the same product at the same time, both stocks count.
  // A deleted product with this name comes back, without the stock it may still have.
  batch.set(doc(PRODUCTS, id), {...details(it), name_key, size, stock: increment(it.qty - (old?.stock || 0)),
    // Left out if there is none, so a late add doesn't wipe the image the product got on another device.
    ...(it.img || old) && {image: it.img || '', image_source: it.src || ''}, created: it.created ? Timestamp.fromMillis(it.created) : Timestamp.now(), deleted: false, moved_to: ''}, {merge: true});
  record(batch, type, id, it.name, it.qty, null, details(it));
}
// What is different between two versions of an item, as it was and as it should be.
function difference(was, now) {
  const a = details(was), b = details(now), keys = Object.keys(a).filter(key => a[key] !== b[key]);
  const pick = from => Object.fromEntries(keys.map(key => [key, from[key]]));
  return {before: pick(a), after: pick(b), stock: tidy(now.qty - was.qty), any: keys.length > 0};
}
function putEdit(batch, id, was, now) {
  const {before, after, stock, any} = difference(was, now);
  if (!any && !stock) return;
  batch.update(doc(PRODUCTS, id), {...after, ...stock && {stock: increment(stock)}});
  record(batch, 'edit', id, now.name, stock, before, after);
}
export function addProduct(it) {
  inBatch(batch => putNew(batch, it));
  return productKey(it.name).id;
}
// Change only what is different from was, the item when its window was opened, so a sale made since still counts.
export async function editProduct(id, was, now) {
  need(id);
  if (productKey(now.name).id !== id) return rename(id, was, now);
  inBatch(batch => putEdit(batch, id, was, now));
}
export function restock(id, qty) {
  const {name} = need(id);
  inBatch(batch => {
    batch.update(doc(PRODUCTS, id), {stock: increment(qty)});
    record(batch, 'restock', id, name, qty);
  });
}
// Marked, not removed: another device may still have to send a sale of it.
export function removeProduct(id) {
  const p = need(id);
  inBatch(batch => {
    batch.update(doc(PRODUCTS, id), {deleted: true, stock: increment(-p.stock)});
    record(batch, 'delete', id, p.name, -p.stock, {...details(toItem(p))});
  });
}
export function setImage(id, image, source) {
  const p = need(id);
  if (source && !source.startsWith(OFF_PRODUCT)) throw new Error('The image source must be an Open Food Facts product.');
  inBatch(batch => {
    batch.update(doc(PRODUCTS, id), {image, image_source: source || ''});
    record(batch, 'edit', id, p.name, 0, {image: !!p.image}, {image: true});
  });
}
// Every sale, for a backup. Without internet some could be missing, so then there is no backup.
const allSales = () => online(() => getDocsFromServer(query(SALES, orderBy('sold_at'))));
export const salesForBackup = async () => readSales(await allSales());
// Save a backup file: items as [id, item] pairs, whose ids are the ones productKey gives, and sales.
// The sales already here stay as they are, also if they were undone. Stock is part of the items, so sales don't change it.
export async function loadBackup(items, sales) {
  const here = new Set(sales.length ? (await allSales()).docs.map(d => d.id) : []), missing = sales.filter(s => !here.has(s.id));
  inBatches(items, (batch, [id, it]) => {
    const p = live(id);
    if (p) putEdit(batch, id, toItem(p), it); else putNew(batch, it);
  });
  putOldSales(missing);
}
const putOldSales = sales => inBatches(sales, (batch, {id, item, name, qty, price, cost, sold}) => putSale(batch, id, item, name, qty, price, cost, Timestamp.fromMillis(sold)),
  (batch, part) => record(batch, 'import', 'sales', part.length + ' sales from a file', 0));

// Import the inventory of the older app, prepared by planImport. Only once, into an empty store. Returns the counts the server has afterwards.
export async function importStore(items, sales) {
  const empty = () => ![...products.values()].some(p => !p.deleted);
  if (!empty() || readSales(await allSales()).length) throw new Error('Importing only works in an empty store.');
  // Marked first, so two devices can't both import.
  await together(async tx => {
    if ((await tx.get(STORE)).data().imported_at) throw new Error('The older inventory was already imported.');
    tx.update(STORE, {imported_at: serverTimestamp()});
  });
  await Promise.all([...inBatches(items, (batch, [, it]) => putNew(batch, it, 'import')), ...putOldSales(sales)]);
  const now = await online(() => getDocsFromServer(PRODUCTS));
  return countStore(now.docs.map(d => d.data()).filter(p => !p.deleted).map(toItem), readSales(await allSales()));
}

// Some things need internet, because they must see the newest data.
async function online(work) {
  const busy = 'This needs the internet. Connect and try again.';
  if (!navigator.onLine) throw new Error(busy);
  try {return await work()}
  catch (e) {throw e.code === 'unavailable' || /offline/.test(e.message) ? new Error(busy) : e}
}
const together = change => online(() => runTransaction(db, change));
const read = async (tx, id) => (await tx.get(doc(PRODUCTS, id))).data();
// Leave the old id pointing to the new one, and take its stock out.
function retire(tx, id, p, to, type) {
  tx.update(doc(PRODUCTS, id), {deleted: true, moved_to: to, stock: increment(-p.stock)});
  record(tx, type, id, p.name, -p.stock);
}
// The id comes from the name, so a new name can mean a new id.
const rename = (id, was, now) => together(async tx => {
  const {id: to, name_key, size} = productKey(now.name), {before, after, stock} = difference(was, now);
  const old = await read(tx, id), other = await read(tx, to);
  if (!old || old.deleted) throw new Error(GONE);
  if (other && !other.deleted) throw new Error(other.name + ' is already in the inventory. Use a different name.');
  const total = old.stock + stock;
  tx.set(doc(PRODUCTS, to), {...old, ...after, name_key, size, stock: increment(total - (other?.stock || 0)), deleted: false, moved_to: ''}, {merge: true});
  record(tx, 'rename', to, now.name, total, before, after);
  retire(tx, id, old, to, 'rename');
});
// Add one product's stock and sales to another, then mark it deleted. Its sales are found through moved_to.
export const mergeProducts = (keep, remove) => together(async tx => {
  const kept = await read(tx, keep), gone = await read(tx, remove);
  if (!kept || kept.deleted || !gone || gone.deleted) throw new Error('One of these products is no longer in the inventory.');
  tx.update(doc(PRODUCTS, keep), {stock: increment(gone.stock), ...!kept.image && gone.image && {image: gone.image, image_source: gone.image_source || ''}});
  record(tx, 'merge', keep, kept.name, gone.stock, null, {merged: remove, name: gone.name});
  retire(tx, remove, gone, keep, 'merge');
});
// A sale made offline can arrive after its product was renamed or merged. Move that stock change to the new one.
const sweeping = new Set();
function sweep() {
  for (const [id, {moved_to, stock}] of products) {
    if (!moved_to || !tidy(stock) || sweeping.has(id)) continue;
    sweeping.add(id);
    together(async tx => {
      const old = await read(tx, id), to = follow(id);
      if (!old.moved_to || !tidy(old.stock) || to === id) return;
      tx.update(doc(PRODUCTS, to), {stock: increment(old.stock)});
      record(tx, 'merge', to, products.get(to).name, old.stock, null, {merged: id, name: old.name});
      retire(tx, id, old, old.moved_to, 'merge');
    }).catch(() => {}).finally(() => sweeping.delete(id)); // Tried again with the next change.
  }
}

// Sales

function putSale(batch, id, product_id, name, qty, price, cost, sold_at) {
  batch.set(doc(SALES, id), {product_id, name, qty, price, cost, total: qty * price, profit: qty * (price - cost), sold_at, undone: false,
    at: serverTimestamp(), uid: auth.currentUser.uid, email: email()});
}
// Record a sale of [{id, qty}] and take it out of stock.
export function sellProducts(list) {
  // Checked first, so either all of it is sold or nothing.
  for (const {id, qty} of list) {
    const p = need(id);
    if (!Number.isInteger(qty) || qty < 1) throw new Error('Enter a whole number, 1 or more.');
    if (p.stock < qty) throw new Error(p.name + ' has only ' + Math.max(0, tidy(p.stock)) + ' left in stock.');
  }
  const sold_at = Timestamp.now();
  inBatches(list, (batch, {id, qty}) => {
    const p = need(id);
    putSale(batch, doc(SALES).id, id, p.name, qty, sell(toItem(p)), p.cost, sold_at);
    batch.update(doc(PRODUCTS, id), {stock: increment(-qty)});
    record(batch, 'sale', id, p.name, -qty);
  });
}
// The rules refuse a second undo of the same sale, and its stock change with it.
export function undoSale({id, item, name, qty}) {
  inBatch(batch => {
    batch.update(doc(SALES, id), {undone: true});
    if (products.has(item)) batch.update(doc(PRODUCTS, item), {stock: increment(qty)});
    record(batch, 'undo', item, name, qty, {sale: id});
  });
}
const between = (from, to, ...more) => query(SALES, ...more, where('sold_at', '>=', Timestamp.fromDate(from)), where('sold_at', '<', Timestamp.fromDate(to)));
const readSales = snap => snap.docs.map(d => ({id: d.id, ...d.data()})).filter(s => !s.undone)
  .map(s => ({id: s.id, item: follow(s.product_id), name: s.name, qty: s.qty, price: s.price, cost: s.cost, sold: s.sold_at.toMillis()}));
// Call show with the sales from one time up to another, now and after each change. Returns a function that stops it.
export const watchSales = (from, to, show, fail) => onSnapshot(query(between(from, to), orderBy('sold_at')), snap => show(readSales(snap)), fail);
export const getSales = async (from, to) => readSales(await getDocs(query(between(from, to), orderBy('sold_at'))));
// Only the totals, added up by the server. This costs far fewer reads than all sales of a month.
export async function sumSales(from, to) {
  return (await getAggregateFromServer(between(from, to, where('undone', '==', false)), {qty: sum('qty'), total: sum('total'), profit: sum('profit')})).data();
}
