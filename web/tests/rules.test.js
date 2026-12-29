// Tests firestore.rules against the Firestore emulator. Run with: npm test
// Never touches the live project: "demo-" projects exist only in the emulator.
import {after, before, beforeEach, test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {deleteApp, initializeApp} from 'firebase/app';
import {
  collection, connectFirestoreEmulator, deleteDoc, deleteField, doc, getDoc, getDocs, getFirestore, increment,
  serverTimestamp, setDoc, setLogLevel, Timestamp, updateDoc, writeBatch,
} from 'firebase/firestore';

const PROJECT = 'demo-rules'; // Not the project of app.test.js, which runs at the same time.
const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8089').split(':');
setLogLevel('silent'); // Refused writes are expected here.

const apps = [];
function connect(name, mockUserToken) {
  const app = initializeApp({projectId: PROJECT, apiKey: 'fake'}, name);
  apps.push(app);
  const db = getFirestore(app);
  connectFirestoreEmulator(db, host, Number(port), mockUserToken && {mockUserToken});
  return db;
}
const user = (uid, verified = true) =>
  connect(uid, {sub: uid, email: uid + '@example.com', email_verified: verified});

const admin = connect('admin', 'owner'); // The emulator's own admin, which skips the rules.
const olive = user('olive'); // Has a store.
const phone = connect('phone', {sub: 'olive', email: 'olive@example.com', email_verified: true}); // Her other device.
const eddie = user('eddie'); // Has another store.
const sam = user('sam'); // Allowed to have a store, but has none yet.
const zoe = user('zoe'); // Signed in, but not allowed to have one.
const una = user('una', false); // Her email address is not verified.
const nobody = connect('nobody'); // Not signed in.

const STORE = 'stores/olive';
const COKE = STORE + '/products/coke_290ml';
const SALE = STORE + '/sales/s1';
const who = uid => ({uid, email: uid + '@example.com', at: serverTimestamp()});
const newStore = (uid, extra) => ({name: 'Test store', email: uid + '@example.com', ...extra});
const coke = extra => ({
  name: 'Coke 290ml', name_key: 'coke', size: '290ml', category: 'Drinks', stock: 10, cost: 15, markup_type: 'pct',
  markup: 20, price: 18, image: '', image_source: '', created: Timestamp.now(), deleted: false, moved_to: '', ...extra,
});
const sale = (uid, extra) => ({
  product_id: 'coke_290ml', name: 'Coke 290ml', qty: 2, price: 18, cost: 15, total: 36, profit: 6,
  sold_at: Timestamp.now(), undone: false, ...who(uid), ...extra,
});
const change = (uid, extra) => ({
  type: 'sale', product_id: 'coke_290ml', name: 'Coke 290ml', before: null, after: null, stock_change: -2,
  changed_at: Timestamp.now(), ...who(uid), ...extra,
});

const allowed = promise => assert.doesNotReject(promise);
const refused = promise => assert.rejects(promise, {code: 'permission-denied'});
const stock = async () => (await getDoc(doc(admin, COKE))).data().stock;

before(async () => {
  const content = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  const r = await fetch(`http://${host}:${port}/emulator/v1/projects/${PROJECT}:securityRules`,
    {method: 'PUT', body: JSON.stringify({rules: {files: [{name: 'firestore.rules', content}]}})});
  assert.ok(r.ok, await r.text());
});
beforeEach(async () => {
  const r = await fetch(`http://${host}:${port}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {method: 'DELETE'});
  assert.ok(r.ok);
  for (const uid of ['olive', 'eddie']) await setDoc(doc(admin, 'stores', uid), newStore(uid));
  for (const uid of ['olive', 'eddie', 'sam', 'una']) await setDoc(doc(admin, 'allowed', uid + '@example.com'), {});
  await setDoc(doc(admin, COKE), coke());
  await setDoc(doc(admin, SALE), sale('eddie'));
  await setDoc(doc(admin, STORE, 'changes/c1'), change('eddie'));
});
after(() => Promise.all(apps.map(deleteApp)));

// Reading
for (const [name, db] of [['the PC', olive], ['the phone', phone]])
  test(name + ' can read the store of its account', async () => {
    await allowed(getDoc(doc(db, STORE)));
    for (const part of ['products', 'sales', 'changes']) assert.equal((await getDocs(collection(db, STORE, part))).size, 1);
  });
for (const [name, db] of [['someone with another store', eddie], ['someone without a store', sam], ['someone not signed in', nobody]])
  test(name + ' can read nothing of it', async () => {
    await refused(getDoc(doc(db, STORE)));
    await refused(getDoc(doc(db, COKE)));
    for (const part of ['products', 'sales', 'changes']) await refused(getDocs(collection(db, STORE, part)));
    await refused(getDocs(collection(db, 'stores')));
  });
for (const [uid, db] of [['eddie', eddie], ['sam', sam]])
  test(uid + ' can write nothing in it', async () => {
    await refused(updateDoc(doc(db, STORE), {name: 'Mine'}));
    await refused(updateDoc(doc(db, COKE), {stock: increment(1)}));
    await refused(setDoc(doc(db, STORE, 'products/hany_'), coke({name: 'Hany', name_key: 'hany', size: ''})));
    await refused(setDoc(doc(db, STORE, 'sales/s2'), sale(uid)));
    await refused(updateDoc(doc(db, SALE), {undone: true}));
    await refused(setDoc(doc(db, STORE, 'changes/c2'), change(uid)));
  });
test('the same product can be in two stores, each with its own stock', async () => {
  await allowed(setDoc(doc(eddie, 'stores/eddie/products/coke_290ml'), coke({stock: 99})));
  await allowed(updateDoc(doc(eddie, 'stores/eddie/products/coke_290ml'), {stock: increment(-1)}));
  assert.equal(await stock(), 10);
});
test('data outside the stores is closed', async () => {
  await refused(getDoc(doc(olive, 'other/x')));
  await refused(setDoc(doc(olive, 'other/x'), {a: 1}));
});

// Creating a store
test('someone who is allowed can see that they have no store yet, and create it', async () => {
  assert.equal((await getDoc(doc(sam, 'stores/sam'))).exists(), false);
  await allowed(setDoc(doc(sam, 'stores/sam'), newStore('sam')));
  await allowed(setDoc(doc(sam, 'stores/sam/products/coke_290ml'), coke()));
});
test('someone who is not allowed cannot create a store, or save anything without one', async () => {
  await refused(setDoc(doc(zoe, 'stores/zoe'), newStore('zoe')));
  await refused(setDoc(doc(zoe, 'stores/zoe/products/coke_290ml'), coke()));
  await refused(setDoc(doc(zoe, 'stores/zoe/sales/s1'), sale('zoe')));
  await refused(setDoc(doc(zoe, 'stores/zoe/changes/c1'), change('zoe')));
});
test('a store can only be made for yourself, with your own email address', async () => {
  await refused(setDoc(doc(sam, 'stores/zoe'), newStore('sam')));
  await refused(setDoc(doc(sam, 'stores/main'), newStore('sam')));
  await refused(setDoc(doc(sam, 'stores/sam'), newStore('zoe')));
  await refused(setDoc(doc(sam, 'stores/sam'), newStore('sam', {extra: 1})));
});
test('creating a store needs a verified email address', async () => {
  await refused(setDoc(doc(una, 'stores/una'), newStore('una')));
  await refused(setDoc(doc(nobody, 'stores/nobody'), newStore('nobody')));
});
test('a store can be renamed and marked as imported, but not given away or deleted', async () => {
  await allowed(updateDoc(doc(olive, STORE), {name: 'New name', imported_at: serverTimestamp()}));
  await refused(updateDoc(doc(olive, STORE), {email: 'sam@example.com'}));
  await refused(updateDoc(doc(olive, STORE), {name: 'x'.repeat(61)}));
  await refused(deleteDoc(doc(olive, STORE)));
});
test('a store can be marked as imported only once', async () => {
  await updateDoc(doc(admin, STORE), {imported_at: Timestamp.fromMillis(1)});
  await allowed(updateDoc(doc(olive, STORE), {name: 'New name'}));
  await refused(updateDoc(doc(olive, STORE), {imported_at: serverTimestamp()}));
  await refused(updateDoc(doc(olive, STORE), {imported_at: deleteField()}));
});

// The list of allowed people, which is only changed in the Firebase console.
test('people can only see whether they are allowed themselves', async () => {
  assert.equal((await getDoc(doc(sam, 'allowed/sam@example.com'))).exists(), true);
  assert.equal((await getDoc(doc(zoe, 'allowed/zoe@example.com'))).exists(), false);
  await refused(getDoc(doc(zoe, 'allowed/sam@example.com')));
  await refused(getDocs(collection(sam, 'allowed')));
});
test('nobody can change the list in the app', async () => {
  await refused(setDoc(doc(zoe, 'allowed/zoe@example.com'), {}));
  await refused(setDoc(doc(olive, 'allowed/zoe@example.com'), {}));
  await refused(deleteDoc(doc(olive, 'allowed/sam@example.com')));
});
test('an entry named everyone lets anyone have a store', async () => {
  await setDoc(doc(admin, 'allowed/everyone'), {});
  assert.equal((await getDoc(doc(zoe, 'allowed/everyone'))).exists(), true);
  await allowed(setDoc(doc(zoe, 'stores/zoe'), newStore('zoe')));
});

// Products
for (const [name, db] of [['the PC', olive], ['the phone', phone]])
  test(name + ' can add and change products', async () => {
    await allowed(setDoc(doc(db, STORE, 'products/hany_'), coke({name: 'Hany', name_key: 'hany', size: ''})));
    await allowed(updateDoc(doc(db, COKE), {cost: 16, price: 20, category: ''}));
    await allowed(updateDoc(doc(db, COKE), {deleted: true}));
  });
test('stock can go below zero', async () => {
  await allowed(updateDoc(doc(phone, COKE), {stock: increment(-12)}));
  assert.equal(await stock(), -2);
});
test('two stock changes at the same moment both count', async () => {
  await Promise.all([updateDoc(doc(olive, COKE), {stock: increment(-1)}), updateDoc(doc(phone, COKE), {stock: increment(-2)})]);
  assert.equal(await stock(), 7);
});
test('a product added again from another device stays one product, with both stocks', async () => {
  await allowed(setDoc(doc(phone, COKE), coke({stock: increment(5)}), {merge: true}));
  assert.equal(await stock(), 15);
  assert.equal((await getDocs(collection(admin, STORE, 'products'))).size, 1);
});
test('a product id must be its name_key and size', async () => {
  await refused(setDoc(doc(phone, STORE, 'products/random'), coke()));
  await refused(updateDoc(doc(phone, COKE), {name_key: 'pepsi'}));
  await refused(setDoc(doc(phone, STORE, 'products/_'), coke({name_key: '', size: ''})));
});
test('a product cannot be removed for good', () => refused(deleteDoc(doc(olive, COKE))));
test('a product can be added without saying anything about its image, so a late add keeps the one it has', async () => {
  const {image, image_source, ...rest} = coke({stock: increment(5)});
  await updateDoc(doc(admin, COKE), {image: 'abc'});
  await allowed(setDoc(doc(phone, COKE), rest, {merge: true}));
  assert.equal((await getDoc(doc(admin, COKE))).data().image, 'abc');
  await allowed(setDoc(doc(phone, STORE, 'products/hany_'), {...rest, name: 'Hany', name_key: 'hany', size: ''}));
});
test('a product with wrong or missing details is refused', async () => {
  for (const wrong of [
    {name: ''}, {name: 5}, {name: 'x'.repeat(201)}, {category: 5}, {stock: '5'}, {cost: -1}, {cost: '1'}, {markup: '1'},
    {markup_type: 'usd'}, {price: '1'}, {image: 'x'.repeat(50 * 1024)}, {image_source: 'https://example.com/'}, {created: 5},
    {deleted: 'no'}, {moved_to: null}, {extra: 1}, {price: deleteField()},
  ]) await assert.rejects(updateDoc(doc(phone, COKE), wrong), {code: 'permission-denied'}, JSON.stringify(wrong).slice(0, 60));
});
test('an image under 50 KB and its Open Food Facts page are accepted', () =>
  allowed(updateDoc(doc(phone, COKE), {image: 'x'.repeat(50 * 1024 - 1), image_source: 'https://world.openfoodfacts.org/product/1'})));

// Sales
function sell(db, uid, id, qty) {
  const batch = writeBatch(db);
  batch.set(doc(db, STORE, 'sales', id), sale(uid, {qty}));
  batch.update(doc(db, COKE), {stock: increment(-qty)});
  batch.set(doc(db, STORE, 'changes', 'sale-' + id), change(uid, {stock_change: -qty}));
  return batch.commit();
}
function undo(db, uid) {
  const batch = writeBatch(db);
  batch.update(doc(db, SALE), {undone: true});
  batch.update(doc(db, COKE), {stock: increment(2)});
  batch.set(doc(collection(db, STORE, 'changes')), change(uid, {type: 'undo', stock_change: 2}));
  return batch.commit();
}
test('two sales at the same moment both count', async () => {
  await Promise.all([sell(olive, 'olive', 's2', 1), sell(phone, 'olive', 's3', 3)]);
  assert.equal(await stock(), 6);
});
test('the same sale sent twice counts once', async () => {
  await sell(phone, 'olive', 's2', 1);
  await refused(sell(phone, 'olive', 's2', 1));
  assert.equal(await stock(), 9);
});
test('a sale undone on two devices returns the stock once', async () => {
  await allowed(undo(olive, 'olive'));
  await refused(undo(phone, 'olive'));
  assert.equal(await stock(), 12);
});
test('a sale cannot be changed, brought back or deleted', async () => {
  await refused(updateDoc(doc(olive, SALE), {qty: 1}));
  await refused(updateDoc(doc(olive, SALE), {undone: true, price: 1}));
  await updateDoc(doc(admin, SALE), {undone: true});
  await refused(updateDoc(doc(olive, SALE), {undone: false}));
  await refused(deleteDoc(doc(olive, SALE)));
});
test('a sale with wrong or missing details is refused', async () => {
  for (const wrong of [
    {qty: 0}, {qty: 1.5}, {qty: '1'}, {price: -1}, {cost: -1}, {total: '36'}, {profit: '6'}, {name: ''}, {product_id: ''},
    {sold_at: 5}, {undone: true}, {extra: 1},
  ]) await assert.rejects(setDoc(doc(phone, STORE, 'sales/bad'), sale('olive', wrong)), {code: 'permission-denied'}, JSON.stringify(wrong));
});

// Who and when
for (const [part, make] of [['sales', sale], ['changes', change]])
  test(part + ' must say truthfully who made them and when', async () => {
    const ref = doc(phone, STORE, part, 'new');
    await refused(setDoc(ref, make('olive', {uid: 'eddie'})));
    await refused(setDoc(ref, make('olive', {email: 'eddie@example.com'})));
    await refused(setDoc(ref, make('olive', {at: Timestamp.fromMillis(0)})));
    await allowed(setDoc(ref, make('olive')));
  });

// Changes
test('a change can never be edited or deleted', async () => {
  await refused(updateDoc(doc(olive, STORE, 'changes/c1'), {stock_change: 5}));
  await refused(deleteDoc(doc(olive, STORE, 'changes/c1')));
});
test('every kind of change is accepted', async () => {
  for (const type of ['add', 'edit', 'restock', 'sale', 'undo', 'rename', 'delete', 'merge', 'import'])
    await allowed(setDoc(doc(phone, STORE, 'changes', type), change('olive', {type, before: {price: 18}, after: {price: 20}})));
});
test('a change with wrong details is refused', async () => {
  for (const wrong of [{type: 'other'}, {before: 'x'}, {after: 5}, {stock_change: '1'}, {name: 5}, {product_id: ''}, {changed_at: 5}, {extra: 1}])
    await assert.rejects(setDoc(doc(phone, STORE, 'changes/bad'), change('olive', wrong)), {code: 'permission-denied'}, JSON.stringify(wrong));
});
