const $=id=>document.getElementById(id);
const peso=n=>(n<0?'-₱':'₱')+Math.abs(n).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
const num=v=>{const n=parseFloat(v);return isFinite(n)?n:0};
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
const profit=i=>i.mode==='pct'?num(i.cost)*num(i.mk)/100:num(i.mk);
// Rounded up to a whole peso. Rounding to the centavo first stops tiny calculation errors adding a peso.
const sell=i=>Math.ceil(round(num(i.cost)+profit(i)));
const whole=n=>peso(n).replace(/\.00$/,'');
const KEY='sari-inventory-v1',SALES='sari-sales-v1';
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const items=new Map(),rows=new Map();
// Must match name_key in server.py.
const nameKey=s=>s.trim().replace(/\s+/g,' ').toLowerCase();
// The other item that already has this name, if any.
const sameName=(name,id)=>[...items].find(([other,it])=>other!==id&&nameKey(it.name)===nameKey(name));
const pending=new Set();
let ready=false,useDb=true,busy=false,retry;

async function api(path,options){
  const r=await fetch(path,options);
  if(!r.ok){const reply=await r.json().catch(()=>({}));throw Object.assign(new Error(reply.error||'Error '+r.status),{status:r.status,reply})}
  return r.json();
}

// Save the items with these ids. An id that is no longer in the list is deleted.
function write(...ids){
  if(useDb){ids.forEach(id=>pending.add(id));flush();return}
  try{localStorage.setItem(KEY,JSON.stringify([...items]));$('status').textContent=''}
  catch(e){$('status').textContent='This browser could not save your change.'}
}

// Send waiting changes to the database, one batch at a time. Retry if it fails.
async function flush(){
  if(busy||!pending.size)return;
  busy=true;clearTimeout(retry);
  const ids=[...pending];pending.clear();
  let ok=true,clash;
  try{
    // Deleted first, so a new item can use the name of a deleted one.
    for(const id of ids)if(!items.has(id))await api('/api/items/'+encodeURIComponent(id),{method:'DELETE'});
    const changed=ids.filter(id=>items.has(id)).map(id=>({...items.get(id),id}));
    if(changed.length)await api('/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(changed)});
    $('status').textContent='';
  }catch(e){
    ids.forEach(id=>pending.add(id));
    if(e.status===409)clash=await dropClash(e).catch(()=>{});
    ok=!!clash;
    if(!ok)$('status').textContent='Not saved yet: '+(e.status?e.message:'the database is not running. Open start.bat and keep this page open.')+' Trying again…';
    if(!ok)retry=setTimeout(flush,3000);
  }
  busy=false;
  if(ok)await flush();
  if(clash){
    const note='Not saved: '+clash.message+' Here it is.';
    openTab('inventory');openItem(clash.reply.other,'',note);$('status').textContent=note;
  }
}
// The name was taken in another window. Go back to the saved item, so the other changes can be saved.
async function dropClash(e){
  const {reply}=e;
  const saved=new Map((await api('/api/items')).map(({id,...it})=>[id,it]));
  pending.delete(reply.item);
  if(saved.has(reply.item))items.set(reply.item,saved.get(reply.item));else items.delete(reply.item);
  if(!items.has(reply.other)&&saved.has(reply.other))items.set(reply.other,saved.get(reply.other));
  render();
  return e;
}
addEventListener('beforeunload',e=>{if(busy||pending.size)e.preventDefault()});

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

// The item's image, or a colored tile with its first letters.
function pic(it,big){
  const s=document.createElement('span'),words=it.name.match(/[\p{L}\p{N}]+/gu)||['?'];
  s.className=big?'pic big':'pic';s.setAttribute('aria-hidden','true');
  const tile=()=>{
    const named=words.filter(w=>/^\p{L}/u.test(w)),hue=[...nameKey(it.name)].reduce((h,c)=>(h*31+c.codePointAt(0))%360,7);
    s.textContent=(named.length?named:words).slice(0,2).map(w=>[...w][0]).join('').toUpperCase();s.style.background='hsl('+hue+' 50% 30%)';
  };
  if(it.img&&useDb){const i=new Image();if(!big)i.loading='lazy';i.alt='';i.onerror=tile;i.src='/images/'+it.img;s.append(i)}else tile();
  return s;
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
  acts.append(edit,confirmButton('Delete',()=>{items.delete(id);write(id);render()}));
  r.append(price,acts);
  return {el:r,f,price,edit};
}

// Edit window. Nothing changes until Save is clicked, except the image, which is saved right away.
let editing; // The id of the item being edited.
const editPrices=()=>({cost:Math.max(0,num($('eCost').value)),mode:$('eMode').value,mk:num($('eMk').value)});
function editPreview(){$('editPreview').textContent=$('eCost').value===''?'':priceNote(editPrices())}
function openEdit(id){
  const it=items.get(id);editing=id;
  $('eName').value=it.name;$('eCat').value=it.cat||'';$('eQty').value=num(it.qty);$('eCost').value=num(it.cost);$('eMk').value=num(it.mk);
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
$('editForm').addEventListener('submit',e=>{
  e.preventDefault();
  const name=$('eName').value.trim(),other=sameName(name,editing);
  if(!name||other){$('editError').textContent=other?'Not saved: '+other[1].name+' is already in the inventory. Use a different name.':'Type a name for the item.';$('eName').focus();return}
  items.set(editing,{...items.get(editing),name,cat:$('eCat').value.trim(),qty:Math.max(0,num($('eQty').value)),...editPrices()});
  write(editing);render();$('edit').close();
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
    cost+=num(it.cost)*num(it.qty);total+=sell(it)*num(it.qty);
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
    name.textContent=it.name;left.textContent=num(it.qty)?num(it.qty)+' left':'Out of stock';if(!num(it.qty))left.className='out';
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
  if(ready&&tab==='summary')showSales();
  if(tab==='settings')showCopyDate();
}
$('tabs').addEventListener('click',e=>{if(e.target.dataset.tab)openTab(e.target.dataset.tab)});

// Add stock: find a product by name and type how many came in. New product shows only if nothing matches.
const STOCK_ROWS=8;
function stockRow(id,it){
  const r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small');
  name.textContent=it.name;s.textContent=num(it.qty)+' in stock · '+whole(sell(it));info.append(name,s);
  const n=input('number','How many '+it.name+' to add'),b=document.createElement('button'),count=document.createElement('span');
  n.min=1;n.step=1;n.inputMode='numeric';n.required=true;n.placeholder='0';
  b.type='button';b.textContent='Add';b.setAttribute('aria-label','Add stock to '+it.name);
  b.addEventListener('click',()=>{
    if(!n.reportValidity())return;
    const now=items.get(id),qty=num(now.qty)+num(n.value);
    items.set(id,{...now,qty});write(id);
    stockDone('Added '+num(n.value)+' to '+now.name+'. Now '+qty+' in stock.');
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
  $('stockList').replaceChildren(...found.slice(0,STOCK_ROWS).map(([id,it])=>stockRow(id,it)));
  if(words.length)$('stockNote').textContent=none?'No product matches. If it is new, add it.':more>0?more+' more. Keep typing to narrow it down.':'';
  $('newProduct').hidden=!none||!$('newItem').hidden;
}
// Clear the search for the next product, and say what was saved.
function stockDone(note){
  $('stockSearch').value='';$('newItem').hidden=true;render();
  $('stockNote').textContent=note;$('stockSearch').focus();
}
// Show one existing product in Add stock, with the amount already typed.
function openItem(id,qty,note){
  const it=items.get(id);if(!it)return;
  $('newItem').hidden=$('newProduct').hidden=true;$('stockSearch').value=it.name;
  const row=stockRow(id,it),n=row.querySelector('input');
  n.value=qty>0?qty:'';$('stockList').replaceChildren(row);$('stockNote').textContent=note;
  n.focus();n.scrollIntoView({block:'center'});
}
$('stockSearch').addEventListener('input',()=>{$('newItem').hidden=true;$('stockNote').textContent='';findStock()});
$('stockSearch').addEventListener('keydown',e=>{if(e.key==='Enter')($('stockList').querySelector('input')||$('newProduct')).focus()});
$('newProduct').addEventListener('click',()=>{
  $('newItem').hidden=false;$('newProduct').hidden=true;
  $('name').value=$('stockSearch').value.trim();preview();
  startNew();$('name').focus();suggest(true);
});

// New product: suggestions while the name is typed. They all come from this computer, except the small photos.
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
  s.className='pic';i.alt='';i.onerror=()=>{if(i.isConnected&&i.getAttribute('src'))s.replaceWith(pic({name:p.name}))};i.src=photoUrl(url);s.append(i);return s;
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
  let found={items:[],off:[],cat:'',priced:[]};
  // If this fails, the form works as it does without suggestions.
  if(useDb&&name.length>1)try{found=await api('/api/suggest?name='+encodeURIComponent(name))}catch(e){}
  if(mine!==asking||$('newItem').hidden)return;
  const here=ids=>ids.filter(id=>items.has(id));
  showHints(found.cat,here(found.priced));
  if(list&&$('nameBox').contains(document.activeElement))showSuggest(here(found.items),found.off);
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

function addItem(name,cat,qty,cost,mode,mk){
  const id=newId();
  items.set(id,{name,cat,qty,cost,mode,mk,created:Date.now()});write(id);render();
  return id;
}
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
    $('stockNote').textContent='Added '+it.name+', but its image was not saved: '+(e instanceof TypeError?'the app did not answer.':e.message)+' To try again, click Edit next to it, then Find image.';
  });
}
// Ids of saved items with a name like this one. Without the database, only exact matches are found.
async function similar(name){
  if(!useDb)return [];
  await settle();
  // If the check fails, the product can still be added. It is saved once the database answers.
  return (await api('/api/similar?name='+encodeURIComponent(name)).catch(()=>[])).filter(id=>items.has(id));
}
let checking=false,newOne; // The product waiting for an answer to "Did you mean ...?"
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
$('similarNew').addEventListener('click',()=>{$('similar').close();saveNew(newOne)});
$('add').addEventListener('submit',async e=>{
  e.preventDefault();
  if(!ready){$('status').textContent='Still loading your items. Try again in a moment.';return}
  const name=$('name').value.trim();if(!name){$('name').focus();return}
  if(checking)return;
  const qty=Math.max(0,num($('qty').value)),other=sameName(name);
  if(other){openItem(other[0],qty,'Not added as new: '+other[1].name+' is already in the inventory. Here it is, so you can add stock to it.');return}
  newOne={name,cat:$('cat').value.trim(),qty,cost:num($('cost').value),mode:$('mode').value,mk:num($('mk').value),photo};
  checking=true;
  const ids=await similar(name);
  checking=false;
  if(ids.length)askSimilar(ids);else saveNew(newOne);
});
$('search').addEventListener('input',render);
// Remember the chosen order in this browser.
try{const v=localStorage.getItem('sari-sort');if(SORTS[v])$('sort').value=v}catch(e){}
$('sort').addEventListener('change',()=>{order();try{localStorage.setItem('sari-sort',$('sort').value)}catch(e){}});

// Settings: the store name shown as the page title. Empty means the original title.
const TITLE=$('storeTitle').textContent;
let store='';
try{store=localStorage.getItem('sari-store')||''}catch(e){}
// Shows the saved name. The box can only be typed in after Edit is clicked.
function showStore(editing){
  $('storeTitle').textContent=store||TITLE;
  $('storeName').value=store;$('storeName').disabled=!editing;$('storeNote').textContent='';
  $('storeEdit').hidden=editing;$('storeSave').hidden=$('storeCancel').hidden=!editing;
  if(editing)$('storeName').select();
}
function saveStore(){
  const name=$('storeName').value.trim();
  try{localStorage.setItem('sari-store',name)}
  catch(e){$('storeNote').textContent='The store name could not be saved.';return}
  store=name;showStore(false);$('storeEdit').focus();
}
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
const THEMES={'':['Same as Windows'],light:['Light'],dark:['Dark']};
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

// The version comes from server.py. Opened directly as a file, the page can't know it.
if(location.protocol!=='file:')api('/api/version').then(v=>{$('versionTitle').textContent='Version '+v.version}).catch(()=>{});

// desktop.py calls this when GitHub has a newer version. An open window, such as a sale being entered, is finished first.
function offerUpdate(version){
  const open=[$('sale'),$('find'),$('hunt'),$('edit'),$('period'),$('merge'),$('similar')].find(d=>d.open);
  if(open){open.addEventListener('close',()=>offerUpdate(version),{once:true});return}
  $('updateTitle').textContent='Update to v'+version+' available. Install now?';
  $('updateNote').textContent='Your items and sales are kept. If you choose Later, the app asks again the next time you open it.';
  $('update').showModal();
}
let updating=false;
$('updateLater').addEventListener('click',()=>$('update').close());
$('update').addEventListener('cancel',e=>{if(updating)e.preventDefault()});
$('updateInstall').addEventListener('click',async()=>{
  updating=$('updateLater').disabled=$('updateInstall').disabled=true;$('updateNote').textContent='Downloading the update. This can take a few minutes…';
  let note;
  // Save the last change first, so the backup has it.
  try{note=!await settle()?'Your last change is not saved yet. Try again in a moment.':await pywebview.api.install_update()}catch(e){note='The update could not be installed.'}
  updating=$('updateLater').disabled=$('updateInstall').disabled=false;$('updateNote').textContent=note;
});

// Add Sale window. The server records the sale and lowers the stock together.
let picked; // Item id -> how many, and the sale's own id. Trying again reuses that id, so a sale is never counted twice.
const localSales=()=>JSON.parse(localStorage.getItem(SALES)||'[]');
const matches=(it,q)=>!q||(it.name+' '+(it.cat||'')).toLowerCase().includes(q);
const chosen=()=>[...picked].filter(([,p])=>p.qty);
function saleTotal(){
  let total=0,pieces=0;
  for(const [id,p] of chosen()){total+=sell(items.get(id))*p.qty;pieces+=p.qty}
  $('saleTotal').textContent='Total: '+whole(total)+(pieces?' ('+pieces+(pieces===1?' piece)':' pieces)'):'');
  $('saleOk').disabled=!pieces;
}
function pickRow(id,it){
  const left=Math.floor(num(it.qty)),r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small');
  name.textContent=it.name;s.textContent=whole(sell(it))+' each · '+(left<1?'Out of stock':num(it.qty)+' in stock');info.append(name,s);
  const n=input('number','How many '+it.name),count=document.createElement('span');
  n.min=0;n.max=left;n.step=1;n.inputMode='numeric';n.value=picked.get(id)?.qty||0;
  const step=(text,by)=>{
    const b=document.createElement('button');b.type='button';b.textContent=text;b.setAttribute('aria-label',(by>0?'Add one ':'Remove one ')+it.name);
    b.addEventListener('click',()=>{n.value=Math.min(left,Math.max(0,num(n.value)+by));change()});
    return b;
  };
  const less=step('−',-1),more=step('+',1);
  const show=()=>{const q=num(n.value);r.className=q?'pick on':'pick';less.disabled=q<=0;more.disabled=q>=left};
  const change=()=>{picked.set(id,{id:newId(),...picked.get(id),qty:num(n.value)});show();saleTotal()};
  n.disabled=left<1;n.addEventListener('input',change);n.addEventListener('focus',()=>n.select());
  count.className='count';count.append(less,n,more);r.append(pic(it),info,count);show();
  return r;
}
// Chosen items stay in the list, at the top, whatever is searched.
function findItems(){
  const q=$('saleSearch').value.trim().toLowerCase(),on=id=>picked.get(id)?.qty?1:0;
  const list=[...items].filter(([id,it])=>on(id)||matches(it,q)).sort((a,b)=>on(b[0])-on(a[0])||byName(a[1],b[1]));
  $('saleList').replaceChildren(...list.map(([id,it])=>pickRow(id,it)));
  if(!list.some(([,it])=>matches(it,q))){const p=document.createElement('p');p.textContent=items.size?'No item matches your search.':'No items yet. Add an item first.';$('saleList').append(p)}
  $('saleList').scrollTop=0;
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

// Save earlier changes before a sale or undo, so an older stock count can't replace the new one.
async function settle(){
  while(busy)await new Promise(r=>setTimeout(r,50));
  if(pending.size)await flush();
  return !busy&&!pending.size;
}
// Returns the stock left of each item sold.
async function saveSale(list){
  if(useDb)return (await api('/api/sales',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(list)})).stock;
  const sold=Date.now();
  localStorage.setItem(SALES,JSON.stringify([...localSales(),...list.map(s=>({...s,sold}))]));
  return Object.fromEntries(list.map(s=>[s.item,num(items.get(s.item).qty)-s.qty]));
}
let selling=false;
$('saleCancel').addEventListener('click',()=>$('sale').close());
$('sale').addEventListener('cancel',e=>{if(selling)e.preventDefault()});
$('saleForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(selling||!chosen().length)return;
  selling=$('saleOk').disabled=$('saleCancel').disabled=true;$('saleError').textContent='';
  const list=chosen().map(([item,p])=>{const it=items.get(item);return {id:p.id,item,name:it.name,qty:p.qty,price:sell(it),cost:num(it.cost)}});
  let sold=false;
  if(!await settle())$('saleError').textContent='Your last change is not saved yet. Try again in a moment.';
  else{
    busy=true;
    try{
      const stock=await saveSale(list);
      for(const id in stock)items.set(id,{...items.get(id),qty:stock[id]});
      sold=true;
    }catch(e){$('saleError').textContent='Sale not saved: '+(e.status?e.message:useDb?'the database is not running. Try again.':'this browser could not save it.')}
    busy=false;
  }
  selling=$('saleOk').disabled=$('saleCancel').disabled=false;
  if(!sold)return;
  if(useDb)flush();else write(...list.map(s=>s.item));
  $('sale').close();render();
  anchor=today();showSales();showToday();
});

// Remove a sale and put its stock back.
async function undoSale(s,button){
  button.disabled=true;
  let error='';
  if(!await settle())error='Your last change is not saved yet. Try again in a moment.';
  else{
    busy=true;
    try{
      let undone=true;
      if(useDb)({undone}=await api('/api/sales/'+encodeURIComponent(s.id),{method:'DELETE'}));
      else localStorage.setItem(SALES,JSON.stringify(localSales().filter(x=>x.id!==s.id)));
      const it=items.get(s.item);
      if(undone&&it)items.set(s.item,{...it,qty:num(it.qty)+s.qty});
    }catch(e){error='Sale not undone: '+(e.status?e.message:useDb?'the database is not running. Try again.':'this browser could not save it.')}
    busy=false;
  }
  button.disabled=false;
  if(error){$($('period').open?'pNote':'salesNote').textContent=error;return}
  if(useDb)flush();else if(items.has(s.item))write(s.item);
  render();showSales();showToday();
}

// Product images. They are shrunk here, so the server only stores them.
const IMAGE_SIZE=400;
// Returns the picture as a base64 JPEG, at most 400 px on its longest side.
async function shrink(blob){
  const pic=await createImageBitmap(blob).catch(()=>{throw new Error('That file is not a picture the app can use. Choose a JPG, PNG or WebP.')}),scale=Math.min(1,IMAGE_SIZE/Math.max(pic.width,pic.height)),c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(pic.width*scale));c.height=Math.max(1,Math.round(pic.height*scale));
  const g=c.getContext('2d');
  g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height); // JPEG has no transparency, which would turn black.
  g.imageSmoothingQuality='high';g.drawImage(pic,0,0,c.width,c.height);pic.close();
  return c.toDataURL('image/jpeg',.85).split(',')[1];
}
// Save a picture for an item, replacing any earlier one. source is the web page it came from, if any.
// auto is the name it was found for when nobody chose it. Then nothing is saved if the item has changed since,
// and only its picture is redrawn, because the owner may be typing somewhere else in the app.
async function saveImage(id,blob,source,auto){
  const data=await shrink(blob);
  if(!await settle())throw new Error('Your last change is not saved yet. Try again in a moment.');
  if(auto&&(items.get(id)?.name!==auto||items.get(id).img))return false;
  busy=true;
  try{
    const image=await api('/api/image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,data,source})});
    if(items.has(id))items.set(id,{...items.get(id),...image});
  }finally{busy=false;flush()}
  if(!auto)render();
  else if(items.has(id)){
    if(rows.has(id))rowPic(rows.get(id),items.get(id));
    if($('edit').open&&editing===id)showPhoto();
  }
  return true;
}

// Run one image job at a time, and say in this note how it went.
let saving=false;
async function photoJob(note,job){
  if(saving)return false;
  let done=false;
  saving=true;$(note).textContent='Saving the image…';
  try{await job();done=true;$(note).textContent='Image saved.'}
  catch(e){$(note).textContent='Image not saved: '+(e instanceof TypeError?'the app did not answer. Try again.':e.message)}
  saving=false;
  if($('edit').open)showPhoto();
  if($('hunt').open)showRest();
  return done;
}
// The image part of the edit window.
function showPhoto(){
  const it=items.get(editing);if(!it)return;
  $('ePic').replaceChildren(pic(it,true));
  $('ePhotoButtons').hidden=!useDb;$('ePickFile').textContent=it.img?'Replace image':'Add image';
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

// Find image: photos from Open Food Facts. The server searches its local copy, or online without one, and keeps to the limits.
const found=new Map(); // Photos found since the app opened, by name, so stopping and starting again doesn't repeat searches.
async function findPhotos(name){
  const r=await api('/api/find-image',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
  found.set(nameKey(name),r.photos);return r;
}
const photoUrl=url=>'/api/photo?url='+encodeURIComponent(url);
async function savePhoto(id,p,auto){
  const r=await fetch(photoUrl(p.url));
  if(!r.ok)throw Object.assign(new Error((await r.json().catch(()=>({}))).error||'the photo could not be downloaded.'),{status:r.status});
  return saveImage(id,await r.blob(),p.source,auto);
}
let finding=0; // Goes up each time the window opens or closes, so a late answer is ignored.
async function openFind(id,name,note,known){
  const mine=++finding;
  $('findTitle').textContent='Find image: '+name;$('findList').replaceChildren();$('findNote').textContent='';
  // Only an online search takes long enough to see this.
  const slow=setTimeout(()=>{if(mine===finding)$('findNote').textContent='Searching Open Food Facts. This can take a minute…'},400);
  $('find').showModal();
  let photos=known,error;
  if(!photos)try{({photos}=await findPhotos(name))}catch(e){error=e instanceof TypeError?'The app did not answer. Try again.':e.message}
  clearTimeout(slow);
  if($('hunt').open)showRest();
  if(mine!==finding)return;
  $('findNote').textContent=error||(photos.length?'Click the right photo to use it. Photos: Open Food Facts.':'No photos found for this name. Try a simpler name, or add an image file instead.');
  $('findList').replaceChildren(...(photos||[]).map(p=>{
    const b=document.createElement('button'),i=new Image(),n=document.createElement('b'),s=document.createElement('small');
    b.type='button';i.alt='';i.src=photoUrl(p.small);n.textContent=p.name;s.textContent=p.about;b.append(i,n,s);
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
const SEARCH_GAP=7000; // Milliseconds for each online search, to stay under 10 a minute.
const BUSY_GAP=30000;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const noImage=()=>[...items].filter(([,it])=>!it.img).sort((a,b)=>byName(a[1],b[1]));
let hunting=0,running=false,unseen=false,saved=0,rest=[]; // hunting goes up at each start and stop, so a stopped search does nothing more.
function showRest(){
  rest=rest.filter(id=>items.has(id)&&!items.get(id).img);
  $('restTitle').hidden=!rest.length;
  $('restList').replaceChildren(...rest.map(restRow));
}
function restRow(id){
  const it=items.get(id),photos=found.get(nameKey(it.name))||[],r=document.createElement('div'),info=document.createElement('div'),name=document.createElement('b'),s=document.createElement('small'),b=document.createElement('button');
  const unchecked=!found.has(nameKey(it.name));
  name.textContent=it.name;s.textContent=unchecked?'Not checked, because Open Food Facts was busy':photos.length?photos.length+(photos.length===1?' possible photo':' possible photos'):'No photos found';info.append(name,s);
  b.type='button';b.textContent=unchecked?'Try again':photos.length?'Choose':'Add image';b.setAttribute('aria-label',b.textContent+' for '+it.name);
  b.addEventListener('click',()=>unchecked?openFind(id,it.name,'huntNote'):photos.length?openFind(id,it.name,'huntNote',photos):pickFile(id,'huntNote'));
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
  let refused=0; // How many products in a row could not be checked. Some names are always refused, so one is skipped.
  for(const [n,[id]] of list.entries()){
    const it=items.get(id);
    if(!it||it.img)continue; // Deleted, merged or given a picture since the start.
    const step=(n+1)+' of '+list.length+': '+it.name;
    $('huntBar').value=n;$('huntNote').textContent=step;$('openHunt').textContent='Finding images: '+(n+1)+' of '+list.length;
    const began=Date.now();
    let photos=found.get(nameKey(it.name)),searches=0;
    for(let tries=1;!photos;tries++){
      try{({photos,searches}=await findPhotos(it.name))}
      catch(e){
        if(stopped())return;
        if(e.status!==503){endHunt(e.status?e.message:'The app did not answer.');return}
        if(tries===2){refused++;break}
        $('huntNote').textContent=step+'. Open Food Facts is busy, so the app will try again in half a minute.';
        await wait(BUSY_GAP);
      }
      if(stopped())return;
    }
    if(photos)refused=0;
    const clear=(photos||[]).filter(p=>p.clear);
    let done=false,offline;
    if(clear.length===1)try{done=await savePhoto(id,clear[0],it.name);if(done)saved++}catch(e){if(e.status===502)offline=e.message}
    if(stopped()){if(done&&!running)endHunt('Stopped.');return}
    if(!done&&items.has(id)&&!items.get(id).img)addRest(id);
    $('huntBar').value=n+1;
    if(offline){endHunt(offline);return}
    if(refused===3){endHunt('Open Food Facts is busy right now. Try again later.');return}
    if(n<list.length-1)await wait(Math.max(0,searches*SEARCH_GAP-(Date.now()-began)));
    if(stopped())return;
  }
  endHunt('Finished.');
}
$('openHunt').addEventListener('click',async()=>{
  if(!ready||$('hunt').open)return;
  showRest();
  if(running||unseen){
    if(!running){unseen=false;$('openHunt').textContent=HUNT}
    $('hunt').showModal();return;
  }
  const local=useDb&&(await api('/api/off-products').catch(()=>({}))).updated;
  if($('hunt').open)return;
  const count=noImage().length,minutes=Math.ceil(count*2*SEARCH_GAP/60000);
  rest=[];showRest();
  $('huntNote').textContent=count?count+(count===1?' product has':' products have')+' no image. The app looks for their names in '+(local?'its copy of Open Food Facts, which is quick. Saving the photos needs the internet.':'Open Food Facts, one at a time, which can take about '+minutes+(minutes===1?' minute.':' minutes.'))+' It saves an image only when there is one clear match, and lists the others for you. You can close this window and keep using the app, or stop at any time.':'Every product has an image.';
  $('huntStart').textContent='Start';$('huntStart').hidden=!count;$('huntStop').hidden=$('huntBar').hidden=true;
  $('hunt').showModal();
});
$('huntStart').addEventListener('click',hunt);
$('huntStop').addEventListener('click',()=>endHunt('Stopped.'));
$('huntClose').addEventListener('click',()=>$('hunt').close());

// The local copy of Open Food Facts. The server downloads a newer one from the app's GitHub release, and Settings shows how it goes.
const mb=n=>(n/1048576).toFixed(1);
let copying=false;
function showCopy({updated,state,done,size}){
  const loading=state==='downloading';
  $('copyDate').textContent=updated?'Last updated: '+showDate(updated+'T00:00',{month:'long',day:'numeric',year:'numeric'}):'Not on this computer yet. Images are searched online, which is slower.';
  $('copyBar').hidden=!loading;$('copyBar').max=size||1;$('copyBar').value=done;
  $('copyCheck').disabled=loading||state==='checking';
  $('copyNote').textContent=loading?'Downloading the list: '+mb(done)+' of '+mb(size)+' MB':{
    checking:'Checking for a newer list…',done:'The newest list was downloaded.',current:'You have the newest list.',none:updated?'There is no newer list to download.':'There is no list to download yet.',
    failed:'The newest list could not be downloaded. Check your internet connection and try again.'+(updated?' The list you have still works.':''),
  }[state]||'';
}
// Also used when Settings opens, because the copy can be replaced while the app is open.
async function showCopyDate(){
  if(useDb&&!copying)try{showCopy(await api('/api/off-products'))}catch(e){$('copyDate').textContent='The date could not be read.'}
}
async function updateCopy(){
  if(!useDb||copying)return;
  copying=true;
  try{
    let now=await api('/api/off-products',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    for(;;){
      showCopy(now);
      if(now.state!=='checking'&&now.state!=='downloading')break;
      await wait(300);now=await api('/api/off-products');
    }
    if(now.state==='done')found.clear(); // Search again with the new list.
  }catch(e){$('copyNote').textContent='The app did not answer. Try again.';$('copyBar').hidden=true;$('copyCheck').disabled=false}
  copying=false;
}
$('copyCheck').addEventListener('click',updateCopy);

// Merge duplicates: add one item's stock and sales to another, then delete it.
const describe=it=>it.name+' · '+num(it.qty)+' in stock · '+whole(sell(it))+(it.cat?' · '+it.cat:'');
let keep='',merging=false; // The id of the item to keep, empty until one is chosen.
function mergeNote(){
  const a=$('mergeA').value,b=$('mergeB').value,ok=a&&b&&a!==b&&keep;
  $('mergeOk').disabled=!ok;
  if(!ok){$('mergeNote').textContent=a&&a===b?'Choose two different products.':a&&b?'Now choose which one to keep.':'';return}
  const kept=items.get(keep),gone=items.get(keep===a?b:a);
  $('mergeNote').textContent='New stock: '+num(kept.qty)+' + '+num(gone.qty)+' = '+(num(kept.qty)+num(gone.qty))+'. The kept product keeps its own name, category and prices. Past sales of the other one move to it, and the other one is deleted. This cannot be undone in the app.';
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
// Returns the stock of the kept item.
async function saveMerge(remove){
  if(useDb)return (await api('/api/merge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({keep,remove})})).stock;
  localStorage.setItem(SALES,JSON.stringify(localSales().map(s=>s.item===remove?{...s,item:keep}:s)));
  return num(items.get(keep).qty)+num(items.get(remove).qty);
}
$('mergeForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if(merging||!keep)return;
  const remove=keep===$('mergeA').value?$('mergeB').value:$('mergeA').value,controls=$('mergeForm').querySelectorAll('button,select,input');
  merging=true;controls.forEach(c=>c.disabled=true);$('mergeError').textContent='';
  let done=false;
  if(!await settle())$('mergeError').textContent='Your last change is not saved yet. Try again in a moment.';
  else{
    busy=true;
    try{
      const qty=await saveMerge(remove);
      const kept=items.get(keep),{img,src}=kept.img?kept:items.get(remove);
      items.set(keep,{...kept,qty,img,src});items.delete(remove);
      done=true;
    }catch(e){$('mergeError').textContent=e.status?'Not merged: '+e.message:useDb?'The database did not answer. Close and reopen the app to see if the merge was saved.':'Not merged: this browser could not save it.'}
    busy=false;
  }
  merging=false;controls.forEach(c=>c.disabled=false);
  if(!done)return;
  if(useDb)flush();else write(keep,remove);
  $('merge').close();render();showSales();showToday();
});

// Sales summaries
const dateKey=d=>new Date(d).toLocaleDateString('en-CA');
const today=()=>dateKey(Date.now());
const addDays=(day,n)=>{const d=new Date(day+'T00:00');d.setDate(d.getDate()+n);return d};
async function salesBetween(from,to){
  return useDb?api('/api/sales?from='+from.getTime()+'&to='+to.getTime()):localSales().filter(s=>s.sold>=from&&s.sold<to);
}
function addUp(list){
  const sum={qty:0,total:0,profit:0};
  for(const s of list){sum.qty+=s.qty;sum.total+=s.qty*s.price;sum.profit+=s.qty*(s.price-s.cost)}
  return sum;
}
// Show the totals of these sales in the boxes whose ids start with this letter, or dashes if they are unknown.
function showTotals(letter,list){
  const {qty,total,profit}=addUp(list||[]);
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
async function showToday(){
  let list;
  try{list=await salesBetween(addDays(today(),0),addDays(today(),1))}catch(e){}
  showTotals('t',list);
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
  const sum=addUp(p.sales),now=p.from<=Date.now()&&p.to>Date.now();
  b.type='button';b.className='sales-card'+(now?' now':'');b.disabled=!p.sales.length;
  name.textContent=(now?VIEWS[view].now+' · ':'')+periodTitle(p);total.textContent=peso(sum.total);
  more.textContent=p.sales.length?'Profit '+peso(round(sum.profit))+' · '+sum.qty+' sold':'No sales';
  b.append(name,total,more);b.addEventListener('click',()=>{opened=p.from.getTime();showPeriod(p);$('period').showModal()});
  return b;
}
// Read the sales for this page and show its cards.
async function showSales(){
  const page=view+anchor,list=pagePeriods();
  for(const b of $('views').children)b.setAttribute('aria-pressed',b.dataset.view===view);
  $('pageTitle').textContent=showDate(pageStart(),view==='month'?{year:'numeric'}:{month:'long',year:'numeric'});
  $('newer').disabled=pageStart(1)>Date.now();
  let sales,note='';
  try{sales=await salesBetween(list.at(-1).from,list[0].to)}
  catch(e){note='The sales could not be read. Open the Sales tab again to retry.'}
  if(page!==view+anchor)return; // Another page was chosen while this one loaded.
  periods=note?[]:list.map(p=>({...p,sales:sales.filter(s=>s.sold>=p.from&&s.sold<p.to)}));
  $('salesNote').textContent=note;$('gallery').replaceChildren(...periods.map(salesCard));
  const p=periods.find(p=>p.from.getTime()===opened);
  if($('period').open&&p)showPeriod(p);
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

// Backup files hold [id, item] pairs, the same format as localStorage.
$('export').addEventListener('click',()=>{
  if(!ready)return;
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify([...items],null,1)],{type:'application/json'}));
  a.download='sari-sari-backup-'+new Date().toLocaleDateString('en-CA')+'.json';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});
function readBackup(text){
  return JSON.parse(text).map(([id,i])=>{
    const name=String(i.name??'').trim();
    if(typeof id!=='string'||!id.trim()||!name)throw new Error('bad item');
    return [id.trim(),{name,cat:String(i.cat??'').trim(),qty:Math.max(0,num(i.qty)),cost:Math.max(0,num(i.cost)),mode:i.mode==='php'?'php':'pct',mk:num(i.mk),created:Math.trunc(num(i.created))}];
  });
}
// Match backup items to the ones here by name, so loading a backup never makes a duplicate.
function matchNames(list){
  const ids=new Map([...items].map(([id,it])=>[nameKey(it.name),id]));
  if(ids.size<items.size)return new Map(list); // There are duplicates to merge first, so match by id only.
  const byKey=new Map();
  for(const [id,it] of list){
    const k=nameKey(it.name),first=byKey.get(k);
    if(first)first[1].qty+=it.qty;else byKey.set(k,[id,it]);
  }
  const out=new Map();
  for(const [k,[,it]] of byKey)if(ids.has(k))out.set(ids.get(k),it);
  for(const [k,[id,it]] of byKey)if(!ids.has(k))out.set(out.has(id)?newId():id,it);
  return out;
}
$('import').addEventListener('click',()=>{if(ready)$('file').click()});
$('file').addEventListener('change',async()=>{
  const file=$('file').files[0];if(!file)return;
  let list,read;
  try{read=readBackup(await file.text());list=[...matchNames(read)]}
  catch(e){$('status').textContent='That file is not a valid backup. Nothing was changed.';return}
  finally{$('file').value=''}
  const same=list.filter(([id])=>items.has(id)).length;
  const combined=read.length-list.length;
  if(!confirm('Load '+list.length+' item(s)?'+(combined?' '+combined+' more with a repeated name will be combined, adding their stock together.':'')+(same?' This replaces the current details of '+same+' item(s) you already have.':'')))return;
  for(const [id,it] of list)items.set(id,{...items.get(id),...it}); // Backups have no images, so keep the ones here.
  write(...list.map(([id])=>id));render();
});

// Load saved items when the page opens. Without server.py, use this browser's storage.
async function load(){
  try{
    if(location.protocol==='file:')useDb=false;
    else try{for(const {id,...it} of await api('/api/items'))items.set(id,it)}
    catch(e){if(e.status===404)useDb=false;else throw e}
    if(!useDb)for(const [k,v] of JSON.parse(localStorage.getItem(KEY)||'[]'))items.set(k,v);
  }catch(e){
    // Stay not ready, so nothing can overwrite the saved items.
    items.clear();
    $('status').textContent='Your saved items could not be read. Reload the page to try again.';
    $('empty').textContent=$('lowNote').textContent='Items not loaded.';showTotals('t');
    return;
  }
  $('nodb').hidden=useDb;$('openHunt').hidden=!useDb;
  ready=true;
  render();
  showSales();showToday();updateCopy();
}
load();
