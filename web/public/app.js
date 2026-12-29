import * as store from './store.js';
import {findPhotos as searchPhotos,nameKey,num,planImport,productKey,profit,readList,readSale,round,sameCounts,sell,similarItems,suggestItems,suggestPhotos} from './logic.js';

const $=id=>document.getElementById(id);
const peso=n=>(n<0?'-₱':'₱')+Math.abs(n).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
const whole=n=>peso(n).replace(/\.00$/,'');
let items=new Map(); // The products as last saved, by id. store.js replaces it after each change, on any device.
const rows=new Map();
let ready=false;
// The other item that already has this name and size, if any.
const sameName=(name,id)=>{const {id:key}=productKey(name);return key!==id&&items.has(key)?[key,items.get(key)]:undefined};
const NO_NAME='Type a name with letters or numbers.';
const plainList=()=>[...items].map(([id,it])=>({id,name:it.name,category:it.cat}));

function input(type,aria){const e=document.createElement('input');e.type=type;e.setAttribute('aria-label',aria);return e}

// The first click asks to confirm. A second click within 3 seconds runs the action.
function confirmButton(label,action){
  const b=document.createElement('button');b.type='button';b.className='del';b.textContent=label;
  let timer;
  const disarm=()=>{clearTimeout(timer);b.classList.remove('armed');b.textContent=label};
  b.addEventListener('click',()=>{
    if(!b.classList.contains('armed')){b.classList.add('armed');b.textContent='Confirm';timer=setTimeout(disarm,3000);return}
    disarm();action(b);
  });
  return b;
}

// Images are saved as base64, without the type. Only a WebP starts with UklGR.
const imageUrl=data=>'data:image/'+(data.startsWith('UklGR')?'webp':'jpeg')+';base64,'+data;
// The item's image, or a colored tile with its first letters.
function pic(it,big){
  const s=document.createElement('span'),words=it.name.match(/[\p{L}\p{N}]+/gu)||['?'];
  s.className=big?'pic big':'pic';s.setAttribute('aria-hidden','true');
  const tile=()=>{
    const named=words.filter(w=>/^\p{L}/u.test(w)),hue=[...nameKey(it.name)].reduce((h,c)=>(h*31+c.codePointAt(0))%360,7);
    s.textContent=(named.length?named:words).slice(0,2).map(w=>[...w][0]).join('').toUpperCase();s.style.background='hsl('+hue+' 50% 30%)';
  };
  if(it.img){const i=new Image();i.alt='';i.onerror=tile;i.src=imageUrl(it.img);s.append(i)}else tile();
  return s;
}

// Make a change, and show why if it can't be made.
function attempt(change){
  try{change();$('status').textContent=''}catch(e){$('status').textContent=e.message;scrollTo(0,0)}
}

// The list only shows items. Edit opens a window to change one.
function makeRow(id){
  const r=document.createElement('div'),price=document.createElement('div'),acts=document.createElement('div'),edit=document.createElement('button'),f={};
  r.className='row';price.className='price';acts.className='acts';
  for(const [k,label] of [['name','Item'],['cat','Category'],['qty','Stock'],['cost','Original ₱'],['mk','Markup']]){
    const cell=document.createElement('div'),t=document.createElement('i');
    f[k]=document.createElement('span');t.textContent=label;cell.className='cell';cell.append(t,f[k]);
    if(k==='name'){const item=document.createElement('div');item.className='wide item';item.append(cell);r.append(item)}else r.append(cell);
  }
  edit.type='button';edit.textContent='Edit';edit.addEventListener('click',()=>openEdit(id));
  acts.append(edit,confirmButton('Delete',()=>attempt(()=>store.removeProduct(id))));
  r.append(price,acts);
  return {el:r,f,price,edit};
}

// Edit window. Nothing changes until Save is clicked, except the image, which is saved right away.
let editing,before; // The id of the item being edited, and the item as it was when the window opened.
const editPrices=()=>({cost:Math.max(0,num($('eCost').value)),mode:$('eMode').value,mk:num($('eMk').value)});
function editPreview(){$('editPreview').textContent=$('eCost').value===''?'':priceNote(editPrices())}
function openEdit(id){
  const it=items.get(id);editing=id;before={...it};
  $('eName').value=it.name;$('eCat').value=it.cat||'';$('eQty').min=Math.min(0,it.qty);$('eQty').value=num(it.qty);$('eCost').value=num(it.cost);$('eMk').value=num(it.mk);
  $('eMode').value=$('eMode').dataset.was=it.mode;
  $('editError').textContent=$('ePhotoNote').textContent='';editPreview();showPhoto();$('edit').showModal();
}
$('editForm').addEventListener('input',editPreview);
// Convert the markup when its type changes, so the selling price stays the same.
$('eMode').addEventListener('change',()=>{
  const it=editPrices(),p=profit({...it,mode:$('eMode').dataset.was});
  $('eMk').value=it.mode==='php'?round(p):(it.cost?Math.floor(p/it.cost*10000+1e-6)/100:0); // Rounded down, so the price doesn't go up a peso.
  $('eMode').dataset.was=it.mode;editPreview();
});
$('editCancel').addEventListener('click',()=>$('edit').close());
let changing=false;
$('edit').addEventListener('cancel',e=>{if(changing)e.preventDefault()});
$('editForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(changing)return;
  const name=$('eName').value.trim(),other=sameName(name,editing);
  if(!productKey(name).id||other){$('editError').textContent=other?'Not saved: '+other[1].name+' is already in the inventory. Use a different name.':NO_NAME;$('eName').focus();return}
  const buttons=$('editForm').querySelectorAll('.buttons button');
  changing=true;buttons.forEach(b=>b.disabled=true);$('editError').textContent='';
  // Only what was changed here is saved, so a sale made meanwhile on another device still counts.
  try{await store.editProduct(editing,before,{name,cat:$('eCat').value.trim(),qty:num($('eQty').value),...editPrices()});$('edit').close()}
  catch(e){$('editError').textContent='Not saved: '+e.message}
  changing=false;buttons.forEach(b=>b.disabled=false);
});

const byAdded=(a,b)=>(a.created||0)-(b.created||0);
const byName=(a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'});
const byStock=(a,b)=>num(a.qty)-num(b.qty);
const SORTS={
  added:byAdded,
  name:byName,
  'name-desc':(a,b)=>byName(b,a),
  stock:(a,b)=>byStock(a,b)||byName(a,b),
  'stock-desc':(a,b)=>byStock(b,a)||byName(a,b),
};

// Put the rows in the chosen order.
function order(){
  const list=$('list');
  const by=SORTS[$('sort').value];
  const els=[...items].sort((a,b)=>by(a[1],b[1])).map(([id])=>rows.get(id).el);
  if(els.some((el,i)=>list.children[i]!==el))list.append(...els);
}

function rowPic(row,it){
  const look=it.name+'|'+(it.img||'');
  if(row.look!==look){row.look=look;row.pic?.remove();row.pic=pic(it);row.f.name.closest('.item').prepend(row.pic)}
}
function render(){
  const q=$('search').value.trim().toLowerCase();
  for(const [id,row] of rows)if(!items.has(id)){row.el.remove();rows.delete(id)}
  const sorted=[...items].sort((a,b)=>(a[1].created||0)-(b[1].created||0));
  let cost=0,total=0,shown=0;const cats=new Set();
  for(const [id,it] of sorted){
    let row=rows.get(id);
    if(!row){row=makeRow(id);rows.set(id,row);$('list').append(row.el)}
    const show={name:it.name,cat:it.cat||'–',qty:num(it.qty),cost:peso(num(it.cost)),mk:it.mode==='pct'?num(it.mk)+'%':peso(num(it.mk))};
    for(const k in show)row.f[k].textContent=show[k];
    row.edit.setAttribute('aria-label','Edit '+it.name);
    rowPic(row,it);
    const gain=sell(it)-num(it.cost);
    row.price.textContent=whole(sell(it));
    const s=document.createElement('small');s.textContent=(gain<0?'Loss ':'Profit ')+peso(Math.abs(gain))+' each';if(gain<0)s.className='loss';row.price.append(s);
    const hit=matches(it,q);
    row.el.style.display=hit?'':'none';if(hit)shown++;
    const have=Math.max(0,num(it.qty));cost+=num(it.cost)*have;total+=sell(it)*have;
    if(it.cat)cats.add(it.cat);
  }
  order();showLow();findStock();
  $('sCount').textContent=items.size;$('sCost').textContent=peso(cost);$('sSell').textContent=peso(total);$('sProfit').textContent=peso(total-cost);
  $('cats').replaceChildren(...[...cats].map(c=>new Option(c)));
  const em=$('empty');
  if(!ready)return;
  em.hidden=shown>0;
  if(!items.size){
    em.textContent='No items yet. Click New product above to add your first one. ';
    const b=document.createElement('button');b.type='button';b.textContent='Or try 3 sample items';
    b.onclick=()=>{[['Coke 290ml (sample)','Drinks',24,15,'pct',20],['Lucky Me Pancit Canton (sample)','Noodles',40,14,'php',3],['Bear Brand 33g (sample)','Milk',30,11,'pct',18]].forEach(a=>addItem(...a))};
    em.append(b);
  }else em.textContent='No item matches your search.';
}

// Home: items to restock soon, lowest first.
const LOW=5,LOW_ROWS=10;
function showLow(){
  if(!ready)return;
  const low=[...items.values()].filter(it=>num(it.qty)<=LOW).sort(SORTS.stock),more=low.length-LOW_ROWS;
  $('low').replaceChildren(...low.slice(0,LOW_ROWS).map(it=>{
    const li=document.createElement('li'),name=document.createElement('span'),left=document.createElement('b');
    name.textContent=it.name;left.textContent=it.qty<0?'Count again ('+it.qty+')':it.qty?it.qty+' left':'Out of stock';if(it.qty<=0)left.className='out';
    li.append(name,left);return li;
  }));
  $('lowNote').textContent=!items.size?'No items yet. Add them in the Inventory tab.':!low.length?'Nothing is running low. Items show here when '+LOW+' or fewer are left.':more>0?'Showing the lowest '+LOW_ROWS+'. '+more+' more in the Inventory tab.':'';
}

function openTab(tab){
  for(const b of $('tabs').children){
    const on=b.dataset.tab===tab;
    $(b.dataset.tab).hidden=!on;
    if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
  scrollTo(0,0);
  if(ready&&tab==='home')showToday();
  if(ready&&tab==='summary')showSales();else stopSales();
  if(tab==='settings'){showCopyDate();showImport()}
}
$('tabs').addEventListener('click',e=>{if(e.target.dataset.tab)openTab(e.target.dataset.tab)});

// Add stock: find a product by name and type how many came in. New product shows only if nothing matches.
const STOCK_ROWS=8;
let typedStock=false; // Whether the note is about the search, and not about what was just saved or found.
function stockRow(id,it){
  const r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small');
  r.dataset.id=id;r.refresh=now=>{name.textContent=now.name;s.textContent=num(now.qty)+' in stock · '+whole(sell(now))};r.refresh(it);info.append(name,s);
  const n=input('number','How many '+it.name+' to add'),b=document.createElement('button'),count=document.createElement('span');
  n.min=1;n.step=1;n.inputMode='numeric';n.required=true;n.placeholder='0';
  b.type='button';b.textContent='Add';b.setAttribute('aria-label','Add stock to '+it.name);
  b.addEventListener('click',()=>{
    if(!n.reportValidity())return;
    const now=items.get(id),more=num(n.value);
    try{store.restock(id,more)}catch(e){$('stockNote').textContent=e.message;return}
    stockDone('Added '+more+' to '+now.name+'. Now '+round(now.qty+more)+' in stock.');
  });
  n.addEventListener('keydown',e=>{if(e.key==='Enter')b.click()});
  r.className='pick';count.className='count';count.append(n,b);r.append(pic(it),info,count);
  return r;
}
function findStock(){
  if(!ready)return;
  const words=nameKey($('stockSearch').value).split(' ').filter(Boolean);
  const found=words.length?[...items].filter(([,it])=>words.every(w=>nameKey(it.name).includes(w))).sort((a,b)=>byName(a[1],b[1])):[];
  const more=found.length-STOCK_ROWS,none=!found.length&&(words.length>0||!items.size);
  // The same rows stay, with their new stock, so a change on another device can't wipe a number being typed.
  const list=found.slice(0,STOCK_ROWS),shown=[...$('stockList').children];
  if(list.length===shown.length&&list.every(([id],n)=>shown[n].dataset.id===id))list.forEach(([,it],n)=>shown[n].refresh(it));
  else $('stockList').replaceChildren(...list.map(([id,it])=>stockRow(id,it)));
  if(words.length&&typedStock)$('stockNote').textContent=none?'No product matches. If it is new, add it.':more>0?more+' more. Keep typing to narrow it down.':'';
  $('newProduct').hidden=!none||!$('newItem').hidden;
}
// Clear the search for the next product, and say what was saved.
function stockDone(note){
  typedStock=false;$('stockSearch').value='';$('newItem').hidden=true;render();
  $('stockNote').textContent=note;$('stockSearch').focus();
}
// Show one existing product in Add stock, with the amount already typed.
function openItem(id,qty,note){
  const it=items.get(id);if(!it)return;
  typedStock=false;$('newItem').hidden=$('newProduct').hidden=true;$('stockSearch').value=it.name;
  const row=stockRow(id,it),n=row.querySelector('input');
  n.value=qty>0?qty:'';$('stockList').replaceChildren(row);$('stockNote').textContent=note;
  n.focus();n.scrollIntoView({block:'center'});
}
$('stockSearch').addEventListener('input',()=>{typedStock=true;$('newItem').hidden=true;$('stockNote').textContent='';findStock()});
$('stockSearch').addEventListener('keydown',e=>{if(e.key==='Enter')($('stockList').querySelector('input')||$('newProduct')).focus()});
$('newProduct').addEventListener('click',()=>{
  $('newItem').hidden=false;$('newProduct').hidden=true;
  $('name').value=$('stockSearch').value.trim();preview();
  startNew();$('name').focus();suggest(true);
});

// New product: suggestions while the name is typed. They all come from this device, except the small photos.
const SUGGEST_WAIT=200;
let asking=0,typing; // asking goes up with each change of the name, so a late answer is ignored.
let photo; // The Open Food Facts product chosen for the new item. Its photo is saved when the item is.
let ownCat='',catChosen=false; // The category to go back to without a suggestion, and whether the owner has changed it.
function closeSuggest(){
  $('suggest').querySelectorAll('img').forEach(i=>i.src=''); // Stops photos still loading, so they don't hold up the next search.
  $('suggest').hidden=true;$('suggest').replaceChildren();
}
// Forget the suggestions of the last product. Its category stays, but a suggestion may replace it.
function startNew(){
  asking++;clearTimeout(typing);closeSuggest();choosePhoto();
  if(!catChosen)$('cat').value=ownCat;
  ownCat=$('cat').value;catChosen=false;$('catHint').textContent=$('priceHint').textContent='';
}
function choosePhoto(p){
  photo=p;$('newPhoto').hidden=!p;$('newPhoto').replaceChildren();
  if(!p)return;
  const s=document.createElement('small'),a=document.createElement('a'),l=document.createElement('a'),b=document.createElement('button');
  a.textContent='Image: Open Food Facts';a.href=p.source;l.textContent='CC BY-SA';l.href='https://creativecommons.org/licenses/by-sa/3.0/';
  for(const link of [a,l]){link.target='_blank';link.rel='noopener'}
  s.append(a,' (',l,')');b.type='button';b.textContent='Remove image';b.addEventListener('click',()=>{choosePhoto();$('name').focus()});
  $('newPhoto').append(offPic(p,p.url),s,b);
}
// A photo from Open Food Facts, or the letter tile if it can't be loaded.
function offPic(p,url){
  const s=document.createElement('span'),i=new Image();
  s.className='pic';i.alt='';i.onerror=()=>{if(i.isConnected&&i.getAttribute('src'))s.replaceWith(pic({name:p.name}))};i.src=url;s.append(i);return s;
}
function suggestRow(image,title,about,choose){
  const b=document.createElement('button'),info=document.createElement('span'),n=document.createElement('b'),s=document.createElement('small');
  b.type='button';n.textContent=title;s.textContent=about;info.append(n,s);b.append(image,info);
  b.addEventListener('click',choose);return b;
}
function showSuggest(own,off){
  closeSuggest();
  const group=(title,list)=>{if(list.length){const h=document.createElement('h3');h.textContent=title;$('suggest').append(h,...list)}};
  group('Already in your store',own.map(id=>{
    const it=items.get(id);
    return suggestRow(pic(it),it.name,num(it.qty)+' in stock · '+whole(sell(it)),()=>{
      const qty=num($('qty').value);$('qty').value='';startNew();
      openItem(id,qty,'You already have this product. Type how many came in, then click Add.');
    });
  }));
  group('From Open Food Facts',off.map(p=>suggestRow(offPic(p,p.small),p.name,p.about,()=>{
    $('name').value=p.fill;closeSuggest();choosePhoto(p);suggest(false);
    $('qty').focus();
  })));
  $('suggest').hidden=!$('suggest').children.length;
}
// The price is only a hint. The owner always types it.
function showHints(cat,priced){
  if(!catChosen){$('cat').value=cat||ownCat;$('catHint').textContent=cat?'Suggested category: '+cat+'. You can change it.':''}
  const prices=priced.map(id=>sell(items.get(id))).filter(p=>p>0),low=Math.min(...prices),high=Math.max(...prices);
  $('priceHint').textContent=prices.length?'Similar items in your store: '+whole(low)+(high>low?'–'+whole(high):''):'';
}
// Look for suggestions now. list tells whether to also show the dropdown, or only the category and price.
async function suggest(list){
  const mine=++asking,name=$('name').value.trim();
  clearTimeout(typing);
  let found={items:[],cat:'',priced:[]},off=[];
  // Without the photo list, the store's own products are still suggested.
  if(name.length>1){found=suggestItems(name,plainList());if(list)off=suggestPhotos((await photoList().catch(()=>({list:[]}))).list,name)}
  if(mine!==asking||$('newItem').hidden)return;
  const here=ids=>ids.filter(id=>items.has(id));
  showHints(found.cat,here(found.priced));
  if(list&&$('nameBox').contains(document.activeElement))showSuggest(here(found.items),off);
}
$('name').addEventListener('input',()=>{
  // The photo belongs to the chosen product, so it goes when nothing is left of its name.
  const words=nameKey($('name').value).split(' ');
  if(photo&&!nameKey(photo.fill).split(' ').some(w=>words.includes(w)))choosePhoto();
  asking++;clearTimeout(typing);
  if($('name').value.trim().length>1)typing=setTimeout(()=>suggest(true),SUGGEST_WAIT);else{closeSuggest();suggest(false)}
});
$('cat').addEventListener('input',()=>{catChosen=true;$('catHint').textContent=''});
$('suggest').addEventListener('mousedown',e=>e.preventDefault()); // Clicking a heading must not close the list.
$('nameBox').addEventListener('focusout',e=>{if(!$('nameBox').contains(e.relatedTarget))closeSuggest()});
$('nameBox').addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('suggest').hidden){e.preventDefault();$('name').focus();closeSuggest();return}
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp'||$('suggest').hidden)return;
  e.preventDefault();
  const list=[$('name'),...$('suggest').querySelectorAll('button')],at=list.indexOf(document.activeElement);
  list[Math.min(list.length-1,Math.max(0,at+(e.key==='ArrowDown'?1:-1)))].focus();
});

const addItem=(name,cat,qty,cost,mode,mk)=>store.addProduct({name,cat,qty,cost,mode,mk});
const priceNote=it=>'Selling price: '+whole(sell(it))+' (profit '+peso(sell(it)-it.cost)+' each)';
function preview(){
  if($('cost').value===''){$('preview').textContent='';return}
  const it={cost:num($('cost').value),mk:num($('mk').value),mode:$('mode').value};
  $('preview').textContent=priceNote(it);
}
$('add').addEventListener('input',preview);
// Save the new product, and keep the category and markup for the next one.
function saveNew(it){
  const id=addItem(it.name,it.cat,it.qty,it.cost,it.mode,it.mk);
  $('add').reset();$('mode').value=it.mode;$('mk').value=it.mk;$('cat').value=it.cat;
  catChosen=true;startNew();preview();stockDone('Added '+it.name+' to your products.');
  // The item is already saved, so a photo that can't be saved only leaves it without an image.
  if(it.photo)savePhoto(id,it.photo,it.name).catch(e=>{
    $('stockNote').textContent='Added '+it.name+', but its image was not saved: '+(e instanceof TypeError?'there is no internet.':e.message)+' To try again, click Edit next to it, then Find image.';
  });
}
let newOne; // The product waiting for an answer to "Did you mean ...?"
function askSimilar(ids){
  $('similarTitle').textContent='Did you mean '+(ids.length===1?items.get(ids[0]).name:'one of these')+'?';
  $('similarList').replaceChildren(...ids.map(id=>{
    const it=items.get(id),r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small'),b=document.createElement('button');
    name.textContent=it.name;s.textContent=num(it.qty)+' in stock · '+whole(sell(it));info.append(name,s);
    b.type='button';b.textContent='Use this one';b.setAttribute('aria-label','Use '+it.name);
    b.addEventListener('click',()=>{$('similar').close();openItem(id,newOne.qty,'Nothing is saved yet. Check how many to add, then click Add.')});
    r.className='pick';r.append(pic(it),info,b);return r;
  }));
  $('similar').showModal();
}
$('similarBack').addEventListener('click',()=>$('similar').close());
// Another device may have added it while the question was open.
$('similarNew').addEventListener('click',()=>{$('similar').close();if(!already(newOne.name,newOne.qty))saveNew(newOne)});
// If this product is already here, show it instead, so stock can be added to it.
function already(name,qty){
  const other=sameName(name);
  if(other)openItem(other[0],qty,'Not added as new: '+other[1].name+' is already in the inventory. Here it is, so you can add stock to it.');
  return other;
}
$('add').addEventListener('submit',e=>{
  e.preventDefault();
  if(!ready){$('status').textContent='Still loading your items. Try again in a moment.';return}
  const name=$('name').value.trim();if(!productKey(name).id){$('preview').textContent=NO_NAME;$('name').focus();return}
  const qty=Math.max(0,num($('qty').value));
  if(already(name,qty))return;
  newOne={name,cat:$('cat').value.trim(),qty,cost:num($('cost').value),mode:$('mode').value,mk:num($('mk').value),photo};
  const ids=similarItems(name,plainList());
  if(ids.length)askSimilar(ids);else saveNew(newOne);
});
$('search').addEventListener('input',render);
// Remember the chosen order in this browser.
try{const v=localStorage.getItem('sari-sort');if(SORTS[v])$('sort').value=v}catch(e){}
$('sort').addEventListener('change',()=>{order();try{localStorage.setItem('sari-sort',$('sort').value)}catch(e){}});

// Settings: the store name shown as the page title. It belongs to the store, so it is the same on every device.
const TITLE=$('storeTitle').textContent;
let storeName='';
// Shows the saved name. The box can only be typed in after Edit is clicked.
function showStore(editing){
  $('storeTitle').textContent=storeName||TITLE;
  $('storeName').value=storeName;$('storeName').disabled=!editing;$('storeNote').textContent='';
  $('storeEdit').hidden=editing;$('storeSave').hidden=$('storeCancel').hidden=!editing;
  if(editing)$('storeName').select();
}
function saveStore(){
  storeName=$('storeName').value.trim();store.renameStore(storeName);
  showStore(false);$('storeEdit').focus();
}
// Settings: import the inventory of the older app, from the file that tools/export_inventory.py makes.
let imported,plan,importing=false; // When it was imported, and the file that was chosen.
const COUNTS={products:['Products'],stock:['Pieces in stock'],pictures:['Products with a picture'],sales:['Sales'],sold:['Pieces sold'],total:['Sales total',peso],profit:['Profit',peso]};
function showImport(){
  if(plan)return; // Its counts stay on the page.
  const empty=!items.size;
  $('importPick').hidden=!!imported||!empty;
  $('importNote').textContent=imported?'The older inventory was imported on '+showDate(imported,{month:'long',day:'numeric',year:'numeric'})+'.':empty?'':'Importing only works in an empty store, and this one already has products.';
}
// The counts of the older app, and of this store once it is imported.
function showCounts(now){
  $('importTable').hidden=false;
  $('importRows').replaceChildren(...Object.entries(COUNTS).map(([key,[label,show=String]])=>{
    const tr=document.createElement('tr'),right=now&&sameCounts({n:now[key]},{n:plan.after[key]});
    for(const v of [label,show(plan.before[key]),now?show(now[key])+(right?' ✓':' ✗'):''])tr.insertCell().textContent=v;
    return tr;
  }));
}
$('importPick').addEventListener('click',()=>$('importFile').click());
$('importFile').addEventListener('change',async()=>{
  const file=$('importFile').files[0];if(!file||importing||imported||items.size)return;
  plan=undefined;$('importTable').hidden=$('importGo').hidden=true;$('importSame').textContent='';
  try{plan=planImport(JSON.parse(await file.text()))}
  catch(e){$('importNote').textContent=(e instanceof SyntaxError?'That file is not an export from the older app.':e.message)+' Nothing was imported.'}
  $('importFile').value='';
  if(!plan)return;
  showCounts();
  const n=plan.combined.length;
  $('importSame').textContent=n?'These have the same name and size, so they become one product with their stock together. The first one keeps its name and prices: '+plan.combined.map(names=>names.join(', ')).join('; ')+'.':'';
  $('importNote').textContent='Check that these numbers match the older app, then click Import.'+(plan.items.length*2+plan.sales.length>18000?' This is a lot at once for the free plan, so the last part may only arrive tomorrow.':'');
  $('importGo').hidden=false;
});
$('importGo').addEventListener('click',async()=>{
  if(importing||!plan)return;
  importing=true;$('importGo').hidden=$('importPick').hidden=true;$('importNote').textContent='Importing. Keep this page open…';
  try{
    for(const [,it] of plan.items)if(it.img.length>=MAX_IMAGE)it.img=await shrink(await(await fetch(imageUrl(it.img))).blob());
    const now=await store.importStore(plan.items,plan.sales);
    showCounts(now);
    $('importNote').textContent=sameCounts(now,plan.after)?'Everything arrived. From now on, use this app and not the older one, because they do not share changes.':'Some numbers are not what they should be. Do not use this store yet, and keep the older app and the file.';
  }catch(e){$('importNote').textContent='Not imported: '+e.message;$('importGo').hidden=!!imported}
  importing=false;
});
const cancelStore=()=>{showStore(false);$('storeEdit').focus()};
showStore(false);
$('storeEdit').addEventListener('click',()=>showStore(true));
$('storeSave').addEventListener('click',saveStore);
$('storeCancel').addEventListener('click',cancelStore);
$('storeName').addEventListener('keydown',e=>{if(e.key==='Enter')saveStore();else if(e.key==='Escape')cancelStore()});

// Settings: color palettes. The colors here are only the samples shown; style.css has the ones the page uses.
const PALETTES={
  '':['Original','#0b6e4f','#4cc79a','#d5ded9','#ffe08a','#17241f'],
  blue:['Blue','#3e92cc','#2a628f','#13293d','#16324f','#18435a'],
  green:['Green','#5bba6f','#3fa34d','#2a9134','#137547','#054a29'],
  purple:['Pastel Purple','#e5d9f2','#f5efff','#cdc1ff','#a594f9','#7371fc'],
  pink:['Pastel Pink','#fbc2b5','#ffa8a9','#f786aa','#a14a76','#cdb2ab'],
  sand:['Sand Brown','#242331','#533e2d','#a27035','#b88b4a','#ddca7d'],
};
const THEMES={'':['Same as this device'],light:['Light'],dark:['Dark']};
// The choice is put on the page as data-palette or data-theme, and remembered in this browser.
function choices(box,setting,list){
  const page=document.documentElement.dataset;
  $(box).append(...Object.entries(list).map(([key,[name,...colors]])=>{
    const l=document.createElement('label'),s=document.createElement('span'),r=document.createElement('input');
    l.className='choice';s.className='swatch';
    s.append(...colors.map(c=>{const i=document.createElement('i');i.style.background=c;return i}));
    r.type='radio';r.name=setting;r.value=key;r.checked=key===(page[setting]||'');
    r.addEventListener('change',()=>{page[setting]=key;try{localStorage.setItem('sari-'+setting,key)}catch(e){}});
    if(colors.length)l.append(s);
    l.append(r,name);return l;
  }));
}
choices('palettes','palette',PALETTES);choices('themes','theme',THEMES);

// Add Sale window. The sale is recorded and the stock lowered together.
let picked=new Map(); // Item id -> how many.
const matches=(it,q)=>!q||(it.name+' '+(it.cat||'')).toLowerCase().includes(q);
const chosen=()=>[...picked].filter(([,qty])=>qty);
function saleTotal(){
  let total=0,pieces=0;
  for(const [id,qty] of chosen()){total+=sell(items.get(id))*qty;pieces+=qty}
  $('saleTotal').textContent='Total: '+whole(total)+(pieces?' ('+pieces+(pieces===1?' piece)':' pieces)'):'');
  $('saleOk').disabled=!pieces;
}
function pickRow(id,it){
  let left;const r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small');
  info.append(name,s);
  const n=input('number','How many '+it.name),count=document.createElement('span');
  n.min=0;n.step=1;n.inputMode='numeric';n.value=picked.get(id)||0;
  const step=(text,by)=>{
    const b=document.createElement('button');b.type='button';b.textContent=text;b.setAttribute('aria-label',(by>0?'Add one ':'Remove one ')+it.name);
    b.addEventListener('click',()=>{n.value=Math.min(left,Math.max(0,num(n.value)+by));change()});
    return b;
  };
  const less=step('−',-1),more=step('+',1);
  const show=()=>{const q=num(n.value);r.className=q?'pick on':'pick';less.disabled=q<=0;more.disabled=q>=left};
  const change=()=>{picked.set(id,num(n.value));show();saleTotal()};
  // Also used when the stock changes on another device while the window is open.
  r.dataset.id=id;r.refresh=now=>{
    left=Math.max(0,Math.floor(now.qty));name.textContent=now.name;s.textContent=whole(sell(now))+' each · '+(left<1?'Out of stock':now.qty+' in stock');
    n.max=left;n.disabled=left<1&&!num(n.value);show();
  };
  n.addEventListener('input',change);n.addEventListener('focus',()=>n.select());
  count.className='count';count.append(less,n,more);r.append(pic(it),info,count);r.refresh(it);
  return r;
}
// Chosen items stay in the list, at the top, whatever is searched.
function findItems(){
  const q=$('saleSearch').value.trim().toLowerCase(),on=id=>picked.get(id)?1:0;
  const list=[...items].filter(([id,it])=>on(id)||matches(it,q)).sort((a,b)=>on(b[0])-on(a[0])||byName(a[1],b[1]));
  $('saleList').replaceChildren(...list.map(([id,it])=>pickRow(id,it)));
  if(!list.some(([,it])=>matches(it,q))){const p=document.createElement('p');p.textContent=items.size?'No item matches your search.':'No items yet. Add an item first.';$('saleList').append(p)}
  $('saleList').scrollTop=0;
}
function refreshSale(){
  for(const id of picked.keys())if(!items.has(id))picked.delete(id);
  for(const r of [...$('saleList').children])if(r.refresh){if(items.has(r.dataset.id))r.refresh(items.get(r.dataset.id));else r.remove()}
  saleTotal();
}
$('addSale').addEventListener('click',()=>{
  if(!ready){$('status').textContent='Still loading your items. Try again in a moment.';return}
  picked=new Map();$('saleSearch').value='';$('saleError').textContent='';
  findItems();saleTotal();$('sale').showModal();$('saleSearch').focus();
});
$('saleSearch').addEventListener('input',findItems);
$('saleFind').addEventListener('click',findItems);
// Enter must not save a sale that is still being entered.
$('saleForm').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();if(e.target===$('saleSearch'))findItems()}});

$('saleCancel').addEventListener('click',()=>$('sale').close());
$('saleForm').addEventListener('submit',e=>{
  e.preventDefault();
  if(!chosen().length)return;
  try{store.sellProducts(chosen().map(([id,qty])=>({id,qty})))}
  catch(e){$('saleError').textContent='Sale not saved: '+e.message;return}
  $('sale').close();anchor=today();
});

// Mark a sale as undone and put its stock back.
function undoSale(s,button){
  button.disabled=true;
  try{store.undoSale(s)}catch(e){$('pNote').textContent='Sale not undone: '+e.message;button.disabled=false}
}

// Product images. They are saved inside the product, so they are shrunk here first.
const IMAGE_SIZES=[[400,.85],[400,.7],[320,.7],[240,.7],[160,.6]],MAX_IMAGE=50*1024; // Longest side in px and quality. The first one that fits is used.
// Returns the picture as a base64 JPEG under 50 KB.
async function shrink(blob){
  const pic=await createImageBitmap(blob).catch(()=>{throw new Error('That file is not a picture the app can use. Choose a JPG, PNG or WebP.')}),c=document.createElement('canvas'),g=c.getContext('2d');
  let data;
  for(const [size,quality] of IMAGE_SIZES){
    const scale=Math.min(1,size/Math.max(pic.width,pic.height));
    c.width=Math.max(1,Math.round(pic.width*scale));c.height=Math.max(1,Math.round(pic.height*scale));
    g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height); // JPEG has no transparency, which would turn black.
    g.imageSmoothingQuality='high';g.drawImage(pic,0,0,c.width,c.height);
    data=c.toDataURL('image/jpeg',quality).split(',')[1];
    if(data.length<MAX_IMAGE)break;
  }
  pic.close();
  return data;
}
// Save a picture for an item, replacing any earlier one. source is the web page it came from, if any.
// auto is the name it was found for when nobody chose it. Then nothing is saved if the item has changed since.
async function saveImage(id,blob,source,auto){
  const data=await shrink(blob);
  if(auto&&(items.get(id)?.name!==auto||items.get(id).img))return false;
  store.setImage(id,data,source);
  return true;
}

// Run one image job at a time, and say in this note how it went.
let saving=false;
async function photoJob(note,job){
  if(saving)return false;
  let done=false;
  saving=true;$(note).textContent='Saving the image…';
  try{await job();done=true;$(note).textContent='Image saved.'}
  catch(e){$(note).textContent='Image not saved: '+(e instanceof TypeError?'there is no internet. Try again later.':e.message)}
  saving=false;
  if($('edit').open)showPhoto();
  if($('hunt').open)showRest();
  return done;
}
// The image part of the edit window.
function showPhoto(){
  const it=items.get(editing);if(!it)return;
  $('ePic').replaceChildren(pic(it,true));
  $('ePickFile').textContent=it.img?'Replace image':'Add image';
  $('eCredit').hidden=!(it.img&&it.src);if(it.src)$('eSource').href=it.src;
}
// Choose an image file on this computer.
let fileFor; // The item id and the note to use.
function pickFile(id,note){fileFor={id,note};$('photoFile').click()}
$('photoFile').addEventListener('change',()=>{
  const file=$('photoFile').files[0];$('photoFile').value='';
  if(file)photoJob(fileFor.note,()=>saveImage(fileFor.id,file));
});
$('ePickFile').addEventListener('click',()=>pickFile(editing,'ePhotoNote'));

// Find image: photos from Open Food Facts. Its list of products comes with the app, and only the photos need internet.
let offList;
const photoList=()=>offList??=fetch('off-products.json').then(r=>{if(!r.ok)throw new Error('Error '+r.status);return r.json()})
  .then(({updated,products})=>({updated,list:readList(products)})).catch(e=>{offList=undefined;throw e}); // Tried again next time.
const findPhotos=async name=>searchPhotos((await photoList()).list,name);
async function savePhoto(id,p,auto){
  const r=await fetch(p.url);
  if(!r.ok)throw new Error('the photo could not be downloaded.');
  return saveImage(id,await r.blob(),p.source,auto);
}
let finding=0; // Goes up each time the window opens or closes, so a late answer is ignored.
async function openFind(id,name,note,known){
  const mine=++finding;
  $('findTitle').textContent='Find image: '+name;$('findList').replaceChildren();$('findNote').textContent='';
  $('find').showModal();
  let photos=known,error;
  if(!photos)try{photos=await findPhotos(name)}catch(e){error='The list of products could not be loaded. Check your internet connection.'}
  if(mine!==finding)return;
  $('findNote').textContent=error||(photos.length?'Click the right photo to use it. Photos: Open Food Facts.':'No photos found for this name. Try a simpler name, or add an image file instead.');
  $('findList').replaceChildren(...(photos||[]).map(p=>{
    const b=document.createElement('button'),i=new Image(),n=document.createElement('b'),s=document.createElement('small');
    b.type='button';i.alt='';i.src=p.small;n.textContent=p.name;s.textContent=p.about;b.append(i,n,s);
    b.addEventListener('click',async()=>{if(await photoJob('findNote',()=>savePhoto(id,p))){$(note).textContent='Image saved.';$('find').close()}});
    return b;
  }));
}
$('eFind').addEventListener('click',()=>{
  const name=$('eName').value.trim();
  if(name)openFind(editing,name,'ePhotoNote');else $('ePhotoNote').textContent='Type a name for the item first.';
});
$('findClose').addEventListener('click',()=>$('find').close());
$('find').addEventListener('close',()=>{finding++});

// Find images for all: one product at a time. Only a single clear match is saved without asking.
// It goes on when its window is closed, and its button in the Inventory tab shows how far it is.
const found=new Map(); // Photos found for products without a clear match, by id.
const noImage=()=>[...items].filter(([,it])=>!it.img).sort((a,b)=>byName(a[1],b[1]));
let hunting=0,running=false,unseen=false,saved=0,rest=[]; // hunting goes up at each start and stop, so a stopped search does nothing more.
function showRest(){
  rest=rest.filter(id=>items.has(id)&&!items.get(id).img);
  $('restTitle').hidden=!rest.length;
  $('restList').replaceChildren(...rest.map(restRow));
}
function restRow(id){
  const it=items.get(id),photos=found.get(id)||[],r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small'),b=document.createElement('button');
  name.textContent=it.name;s.textContent=photos.length?photos.length+(photos.length===1?' possible photo':' possible photos'):'No photos found';info.append(name,s);
  b.type='button';b.textContent=photos.length?'Choose':'Add image';b.setAttribute('aria-label',b.textContent+' for '+it.name);
  b.addEventListener('click',()=>photos.length?openFind(id,it.name,'huntNote',photos):pickFile(id,'huntNote'));
  r.className='pick';r.append(pic(it),info,b);return r;
}
// Added on its own, so the list doesn't move or lose a click while the search goes on.
function addRest(id){rest.push(id);$('restTitle').hidden=false;$('restList').append(restRow(id))}
const HUNT=$('openHunt').textContent;
function endHunt(text){
  hunting++;running=false;unseen=!$('hunt').open;
  $('openHunt').textContent=unseen?'See images found':HUNT;
  $('huntNote').textContent=text+' '+saved+(saved===1?' image':' images')+' saved.';
  $('huntStop').hidden=$('huntBar').hidden=true;$('huntStart').hidden=!noImage().length;$('huntStart').textContent='Start again';
  showRest();
}
async function hunt(){
  const mine=++hunting,list=noImage(),stopped=()=>mine!==hunting;
  running=true;saved=0;rest=[];showRest();
  $('huntStart').hidden=true;$('huntStop').hidden=$('huntBar').hidden=false;$('huntBar').max=list.length;$('huntStop').focus();
  for(const [n,[id]] of list.entries()){
    const it=items.get(id);
    if(!it||it.img)continue; // Deleted, merged or given a picture since the start.
    $('huntBar').value=n;$('huntNote').textContent=(n+1)+' of '+list.length+': '+it.name;$('openHunt').textContent='Finding images: '+(n+1)+' of '+list.length;
    let photos;
    try{photos=await findPhotos(it.name)}catch(e){if(!stopped())endHunt('The list of products could not be loaded. Check your internet connection.');return}
    if(stopped())return;
    found.set(id,photos);
    const clear=photos.filter(p=>p.clear);
    let done=false,offline=false;
    if(clear.length===1)try{done=await savePhoto(id,clear[0],it.name);if(done)saved++}catch(e){offline=e instanceof TypeError}
    if(stopped()){if(done&&!running)endHunt('Stopped.');return}
    if(!done&&items.has(id)&&!items.get(id).img)addRest(id);
    $('huntBar').value=n+1;
    if(offline){endHunt('The photos could not be downloaded. Check your internet connection.');return}
  }
  endHunt('Finished.');
}
$('openHunt').addEventListener('click',()=>{
  if(!ready||$('hunt').open)return;
  showRest();
  if(running||unseen){
    if(!running){unseen=false;$('openHunt').textContent=HUNT}
    $('hunt').showModal();return;
  }
  const count=noImage().length;
  rest=[];showRest();
  $('huntNote').textContent=count?count+(count===1?' product has':' products have')+' no image. The app looks for their names in its copy of Open Food Facts, which is quick. Saving the photos needs the internet. It saves an image only when there is one clear match, and lists the others for you. You can close this window and keep using the app, or stop at any time.':'Every product has an image.';
  $('huntStart').textContent='Start';$('huntStart').hidden=!count;$('huntStop').hidden=$('huntBar').hidden=true;
  $('hunt').showModal();
});
$('huntStart').addEventListener('click',hunt);
$('huntStop').addEventListener('click',()=>endHunt('Stopped.'));
$('huntClose').addEventListener('click',()=>$('hunt').close());

// Settings shows how new the list of products is.
async function showCopyDate(){
  try{$('copyDate').textContent='Last updated: '+showDate((await photoList()).updated+'T00:00',{month:'long',day:'numeric',year:'numeric'})}
  catch(e){$('copyDate').textContent='The date could not be read.'}
}

// Merge duplicates: add one item's stock and sales to another, then delete it.
const describe=it=>it.name+' · '+num(it.qty)+' in stock · '+whole(sell(it))+(it.cat?' · '+it.cat:'');
let keep='',merging=false; // The id of the item to keep, empty until one is chosen.
function mergeNote(){
  const a=$('mergeA').value,b=$('mergeB').value,ok=a&&b&&a!==b&&keep;
  $('mergeOk').disabled=!ok;
  if(!ok){$('mergeNote').textContent=a&&a===b?'Choose two different products.':a&&b?'Now choose which one to keep.':'';return}
  const kept=items.get(keep),gone=items.get(keep===a?b:a);
  $('mergeNote').textContent='New stock: '+num(kept.qty)+' + '+num(gone.qty)+' = '+(num(kept.qty)+num(gone.qty))+'. The kept product keeps its own name, category and prices. Past sales of the other one move to it, and the other one is deleted. This cannot be undone in the app, and needs the internet.';
}
function mergeChoices(){
  const a=$('mergeA').value,b=$('mergeB').value;
  keep='';$('mergeError').textContent='';
  $('mergeKeep').replaceChildren(...(a&&b&&a!==b?[a,b]:[]).map(id=>{
    const l=document.createElement('label'),r=document.createElement('input');
    l.className='choice';r.type='radio';r.name='keep';
    r.addEventListener('change',()=>{keep=id;mergeNote()});
    l.append(r,'Keep '+describe(items.get(id)));return l;
  }));
  mergeNote();
}
$('openMerge').addEventListener('click',()=>{
  if(!ready)return;
  const list=[...items].sort((a,b)=>byName(a[1],b[1]));
  for(const s of [$('mergeA'),$('mergeB')])s.replaceChildren(new Option('Choose a product',''),...list.map(([id,it])=>new Option(describe(it),id)));
  mergeChoices();$('merge').showModal();
});
$('mergeA').addEventListener('change',mergeChoices);$('mergeB').addEventListener('change',mergeChoices);
$('mergeCancel').addEventListener('click',()=>$('merge').close());
$('merge').addEventListener('cancel',e=>{if(merging)e.preventDefault()});
$('mergeForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(merging||!keep)return;
  const remove=keep===$('mergeA').value?$('mergeB').value:$('mergeA').value,controls=$('mergeForm').querySelectorAll('button,select,input');
  merging=true;controls.forEach(c=>c.disabled=true);$('mergeError').textContent='';
  try{await store.mergeProducts(keep,remove);$('merge').close()}
  catch(e){$('mergeError').textContent='Not merged: '+e.message}
  merging=false;controls.forEach(c=>c.disabled=false);
});

// Sales summaries
const dateKey=d=>new Date(d).toLocaleDateString('en-CA');
const today=()=>dateKey(Date.now());
const addDays=(day,n)=>{const d=new Date(day+'T00:00');d.setDate(d.getDate()+n);return d};
function addUp(list){
  const sum={qty:0,total:0,profit:0};
  for(const s of list){sum.qty+=s.qty;sum.total+=s.qty*s.price;sum.profit+=s.qty*(s.price-s.cost)}
  return sum;
}
// Show the totals of these sales in the boxes whose ids start with this letter, or dashes if they are unknown.
function showTotals(letter,list){
  const {qty,total,profit}=list?addUp(list):{};
  $(letter+'Total').textContent=list?peso(total):'–';$(letter+'Profit').textContent=list?peso(round(profit)):'–';$(letter+'Qty').textContent=list?qty:'–';
}
function sumRow(name,{qty,total,profit}){
  const tr=document.createElement('tr');
  for(const v of [name,qty,peso(total),peso(round(profit))])tr.insertCell().textContent=v;
  return tr;
}
// List each item sold, highest sales first. Hidden if there are none.
function showItems(letter,list){
  const byItem=new Map();
  for(const s of list)byItem.set(s.item,[...byItem.get(s.item)||[],s]);
  $(letter+'More').hidden=!list.length;
  $(letter+'List').replaceChildren(...[...byItem.values()].map(sales=>({name:sales.at(-1).name,...addUp(sales)})).sort((a,b)=>b.total-a.total).map(r=>sumRow(r.name,r)));
}
// Watches today's sales, so a sale on another device shows here too. Starts again after midnight.
let todayShown,stopToday=()=>{};
function showToday(){
  if(todayShown===today())return;
  stopToday();todayShown=today();
  stopToday=store.watchSales(addDays(today(),0),addDays(today(),1),list=>showTotals('t',list),()=>{todayShown=undefined;showTotals('t')});
}
// Sales tab: a gallery with one card for each day, week or month. A card opens its details.
// Daily and weekly show the month that has the anchor day in it. Monthly shows its year.
let view='day',anchor=today(),opened; // The start time of the period whose details are open.
let periods=[];
const VIEWS={
  day:{now:'Today',title:{weekday:'short',month:'short',day:'numeric'}},
  week:{now:'This week'},
  month:{now:'This month',title:{month:'long'}},
};
const showDate=(d,options)=>new Date(d).toLocaleDateString('en-PH',options);
const lastDay=p=>new Date(p.to-1);
function periodTitle(p,year){
  const options={...VIEWS[view].title||{month:'short',day:'numeric'},...year&&{year:'numeric'}};
  return view==='week'?showDate(p.from,{month:'short',day:'numeric'})+' to '+showDate(lastDay(p),options):showDate(p.from,options);
}
// The start of the page shown, or of one this many pages later.
function pageStart(by=0){const a=addDays(anchor,0);return view==='month'?new Date(a.getFullYear()+by,0,1):new Date(a.getFullYear(),a.getMonth()+by,1)}
// The days, weeks (Monday to Sunday) or months on this page, without the ones still to come. Newest first.
function pagePeriods(){
  const from=pageStart(),end=pageStart(1),list=[];
  if(view==='week')from.setDate(1-(from.getDay()+6)%7);
  while(from<end&&from<=Date.now()){
    const p={from:new Date(from)};
    if(view==='month')from.setMonth(from.getMonth()+1);else from.setDate(from.getDate()+(view==='week'?7:1));
    list.push({...p,to:new Date(from)});
  }
  return list.reverse();
}
function salesCard(p){
  const b=document.createElement('button'),name=document.createElement('span'),total=document.createElement('b'),more=document.createElement('small');
  const {sum}=p,now=p.from<=Date.now()&&p.to>Date.now();
  b.type='button';b.className='sales-card'+(now?' now':'');b.disabled=!sum.qty;
  name.textContent=(now?VIEWS[view].now+' · ':'')+periodTitle(p);total.textContent=peso(sum.total);
  more.textContent=sum.qty?'Profit '+peso(round(sum.profit))+' · '+sum.qty+' sold':'No sales';
  b.append(name,total,more);b.addEventListener('click',()=>openPeriod(p));
  return b;
}
// Watch the sales of this page and show its cards. For a year, the server only adds up the totals of each month.
let page,stopWatching=()=>{};
function stopSales(){stopWatching();stopWatching=()=>{};page=undefined}
function showCards(list){
  periods=list;$('salesNote').textContent='';$('gallery').replaceChildren(...list.map(salesCard));
  const p=list.find(p=>p.from.getTime()===opened);
  if($('period').open&&p?.sales)showPeriod(p);
}
async function showSales(){
  const list=pagePeriods(),mine=view+dateKey(list[0].from)+dateKey(list.at(-1).from);
  for(const b of $('views').children)b.setAttribute('aria-pressed',b.dataset.view===view);
  $('pageTitle').textContent=showDate(pageStart(),view==='month'?{year:'numeric'}:{month:'long',year:'numeric'});
  $('newer').disabled=pageStart(1)>Date.now();
  if(page===mine)return;
  stopSales();page=mine;
  $('salesNote').textContent='Loading sales…';$('gallery').replaceChildren();
  const fail=note=>{if(page===mine){stopSales();$('salesNote').textContent=note}};
  if(view==='month'){
    try{const sums=await Promise.all(list.map(p=>store.sumSales(p.from,p.to)));if(page===mine)showCards(list.map((p,n)=>({...p,sum:sums[n]})))}
    catch(e){fail('Monthly totals need the internet. Connect, then open the Sales tab again.')}
  }else stopWatching=store.watchSales(list.at(-1).from,list[0].to,
    sales=>showCards(list.map(p=>{const mine=sales.filter(s=>s.sold>=p.from&&s.sold<p.to);return {...p,sales:mine,sum:addUp(mine)}})),
    ()=>fail('The sales could not be read. Open the Sales tab again to retry.'));
}
// The sales of a month are only read when its card is opened.
async function openPeriod(p){
  opened=p.from.getTime();
  if(!p.sales)try{$('salesNote').textContent='Loading sales…';p.sales=await store.getSales(p.from,p.to);$('salesNote').textContent=''}
    catch(e){$('salesNote').textContent='The sales could not be read. Check your internet connection.';return}
  if(opened===p.from.getTime()&&!$('period').open){showPeriod(p);$('period').showModal()}
}
// Fill in the details window: the totals, the items sold, and each sale of a day or each day of a week or month.
function showPeriod(p){
  const list=p.sales,byDay=view!=='day';
  $('periodTitle').textContent=periodTitle(p,true);
  $('pNote').textContent=list.length?'':'No sales.';
  showTotals('p',list);showItems('p',list);
  $('pEach').hidden=byDay||!list.length;$('pByDay').hidden=!byDay||!list.length;
  $('pSales').replaceChildren(...(byDay?[]:[...list].reverse()).map(s=>{
    const tr=document.createElement('tr'),time=new Date(s.sold).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'});
    for(const v of [s.name,time,s.qty,peso(s.qty*s.price)])tr.insertCell().textContent=v;
    const undo=confirmButton('Undo',b=>undoSale(s,b));undo.title='Undo sale of '+s.name+' at '+time;
    tr.insertCell().append(undo);
    return tr;
  }));
  const days=new Map();
  if(byDay)for(const s of list){const d=showDate(s.sold,VIEWS.day.title);if(!days.has(d))days.set(d,[]);days.get(d).push(s)}
  $('pDays').replaceChildren(...[...days].map(([d,sales])=>sumRow(d,addUp(sales))));
}
$('views').addEventListener('click',e=>{if(e.target.dataset.view){view=e.target.dataset.view;showSales()}});
// The anchor is the newest day of the page, so changing the view stays near it.
function turnPage(by){const d=dateKey(pageStart(by+1)-1);anchor=d>today()?today():d;showSales()}
$('older').addEventListener('click',()=>turnPage(-1));$('newer').addEventListener('click',()=>turnPage(1));
$('periodClose').addEventListener('click',()=>$('period').close());

// A backup file holds {items, sales}, with the items as [id, item] pairs. Older versions of the app saved only those pairs.
$('export').addEventListener('click',async()=>{
  if(!ready)return;
  let sales;
  $('export').disabled=true;$('status').textContent='';
  try{sales=await store.salesForBackup()}catch(e){$('status').textContent='No backup was made. '+e.message}
  $('export').disabled=false;
  if(!sales)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify({items:[...items],sales},null,1)],{type:'application/json'}));
  a.download='sari-sari-backup-'+new Date().toLocaleDateString('en-CA')+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});
function readBackup(text){
  const file=JSON.parse(text),{items:list,sales=[]}=Array.isArray(file)?{items:file}:file;
  return {list:readItems(list),sales:sales.map(readSale)};
}
function readItems(list){
  return list.map(([id,i])=>{
    const name=String(i.name??'').trim();
    const {id:key}=productKey(name);
    if(typeof id!=='string'||!key||name.length>200)throw new Error('bad item');
    // Older backups have the name of an image file, which is not in the backup.
    const image=typeof i.img==='string'&&/^(\/9j\/|UklGR)[\w+/]+=*$/.test(i.img)&&i.img.length<MAX_IMAGE;
    return [key,{img:image?i.img:'',src:image&&String(i.src||''),name,cat:String(i.cat??'').trim().slice(0,100),qty:Math.max(0,num(i.qty)),cost:Math.max(0,num(i.cost)),mode:i.mode==='php'?'php':'pct',mk:num(i.mk),created:Math.trunc(num(i.created))}];
  });
}
// The ids come from the names, so loading a backup never makes a duplicate. Two with the same name become one.
function matchNames(list){
  const out=new Map();
  for(const [id,it] of list)if(out.has(id))out.get(id).qty+=it.qty;else out.set(id,it);
  return out;
}
$('import').addEventListener('click',()=>{if(ready)$('file').click()});
$('file').addEventListener('change',async()=>{
  const file=$('file').files[0];if(!file)return;
  let list,read,sales;
  try{({list:read,sales}=readBackup(await file.text()));list=[...matchNames(read)]}
  catch(e){$('status').textContent='That file is not a valid backup. Nothing was changed.';return}
  finally{$('file').value=''}
  const same=list.filter(([id])=>items.has(id)).length;
  const combined=read.length-list.length;
  if(!confirm('Load '+list.length+' item(s)'+(sales.length?' and '+sales.length+' sale(s), except the sales you already have':'')+'?'+(combined?' '+combined+' more with a repeated name will be combined, adding their stock together.':'')+(same?' This replaces the current details of '+same+' item(s) you already have.':'')))return;
  try{await store.loadBackup(list,sales);$('status').textContent=''}catch(e){$('status').textContent='The backup was not loaded. '+e.message}
});

// Signing in. The page shows only the welcome card until the store is open.
const WELCOME={
  loading:['Loading…',''],
  out:['Welcome','Sign in with the Google account you use for the store.','Sign in with Google'],
  none:['Create your store','This account has no store yet. It gets its own products, stock and sales. To use a store you already have, sign in with the account you made it with.','Create store'],
  stranger:['This account cannot have a store yet','Ask the person who set up the app to allow this email address, then try again: ','Try again'],
  offline:['Connect to the internet','This device has no copy of the store yet. It needs the internet once, and works without it after that.','Try again'],
  error:['The store could not be opened','Check your internet connection, then try again.','Try again'],
};
let state;
function showState(now){
  state=now;const open=now==='in',[title,text,button]=WELCOME[now]||[];
  // Asks the browser not to clear sales that are not sent yet when the device is full.
  if(open&&!ready){ready=true;render();showToday();navigator.storage?.persist?.()}
  if(ready&&now==='error'){$('status').textContent='The app lost its connection to the store. Close it and open it again.';return}
  if(!open&&ready){ // Signed out.
    ready=false;items=new Map();stopSales();render();
    document.querySelectorAll('dialog[open]').forEach(d=>d.close());
    for(const b of $('tabs').children)$(b.dataset.tab).hidden=true;
  }
  $('welcome').hidden=open;$('tabs').hidden=!open;
  if(open){if([...$('tabs').children].every(b=>$(b.dataset.tab).hidden))openTab('home');return}
  $('welcomeTitle').textContent=title;$('welcomeText').textContent=text+(now==='stranger'?store.auth.currentUser.email:'');
  $('newStoreBox').hidden=now!=='none';$('welcomeGo').hidden=!button;$('welcomeGo').disabled=false;$('welcomeGo').textContent=button||'';
  $('welcomeOut').hidden=now==='out'||now==='loading';
}
$('welcomeGo').addEventListener('click',async()=>{
  if(state!=='out'&&state!=='none'){location.reload();return}
  $('welcomeGo').disabled=true;$('status').textContent='';
  try{await(state==='out'?store.signIn():store.createStore($('newStore').value.trim()))}
  catch(e){if(!/popup-closed|cancelled-popup/.test(e.code))$('status').textContent=(state==='out'?'You are not signed in: ':'The store was not created: ')+(/network|unavailable/.test(e.code)?'there is no internet.':e.message)}
  $('welcomeGo').disabled=false;
});
for(const id of ['welcomeOut','signOut'])$(id).addEventListener('click',async()=>{
  $(id).disabled=true;$('status').textContent='';
  try{await store.leave()}catch(e){$('status').textContent=e.message;scrollTo(0,0)}
  $(id).disabled=false;
});

let offline; // Only said after a few seconds, because the app always starts from the copy on this device.
store.start({
  state:showState,
  store({name,email,imported:when}){
    storeName=name;imported=when;showImport();
    $('account').textContent='Signed in as '+email+'. Use the same account on your other devices to see this store there.';
    if($('storeSave').hidden)showStore(false);
  },
  items(now){
    items=now;if(!ready)return;
    render();showImport();
    if($('sale').open)refreshSale();
    if($('edit').open)showPhoto();
    if($('hunt').open)showRest();
  },
  online(yes){clearTimeout(offline);if(yes)$('sync').hidden=true;else offline=setTimeout(()=>$('sync').hidden=false,3000)},
  refused(text){$('status').textContent=text},
});
// The copy of the app for opening without internet. A new version never replaces the app by itself, because a sale may be half entered.
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(copy=>{
  const offer=()=>{if(copy.waiting&&navigator.serviceWorker.controller)$('fresh').hidden=false};
  offer();
  copy.addEventListener('updatefound',()=>copy.installing.addEventListener('statechange',offer));
  const look=()=>copy.update().catch(()=>{}); // Fails without internet.
  setInterval(look,3600000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)look()});
  $('freshGo').addEventListener('click',()=>{
    navigator.serviceWorker.addEventListener('controllerchange',()=>location.reload(),{once:true});
    copy.waiting?.postMessage('update');
  });
}).catch(()=>{}); // Without it, the app only needs internet to open.
if(!store.configured){showState('error');$('welcomeText').textContent='The Firebase project is not set up yet. See firebase-config.js.'}
