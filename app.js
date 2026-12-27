const $=id=>document.getElementById(id);
const peso=n=>(n<0?'-₱':'₱')+Math.abs(n).toLocaleString('en-PH',{minimumFractionDigits:2,maximumFractionDigits:2});
const num=v=>{const n=parseFloat(v);return isFinite(n)?n:0};
const round=n=>Math.round((n+Number.EPSILON)*100)/100;
const profit=i=>i.mode==='pct'?num(i.cost)*num(i.mk)/100:num(i.mk);
const sell=i=>round(num(i.cost)+profit(i));
const KEY='sari-inventory-v1',SALES='sari-sales-v1';
const newId=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const items=new Map(),rows=new Map();
const pending=new Set();
let ready=false,useDb=true,busy=false,retry;

async function api(path,options){
  const r=await fetch(path,options);
  if(!r.ok){const e=new Error((await r.json().catch(()=>({}))).error||'Error '+r.status);e.status=r.status;throw e}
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
  let ok=true;
  try{
    const changed=ids.filter(id=>items.has(id)).map(id=>({...items.get(id),id}));
    if(changed.length)await api('/api/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(changed)});
    for(const id of ids)if(!items.has(id))await api('/api/items/'+encodeURIComponent(id),{method:'DELETE'});
    $('status').textContent='';
  }catch(e){
    ok=false;ids.forEach(id=>pending.add(id));
    $('status').textContent='Not saved yet: '+(e.status?e.message:'the database is not running. Open start.bat and keep this page open.')+' Trying again…';
    retry=setTimeout(flush,3000);
  }
  busy=false;
  if(ok)flush();
}
addEventListener('beforeunload',e=>{if(busy||pending.size)e.preventDefault()});

function field(label,cls,el){const l=document.createElement('label');l.className=cls;const t=document.createElement('i');t.textContent=label;l.append(t,el);return l}
function input(type,aria){const e=document.createElement('input');e.type=type;e.setAttribute('aria-label',aria);if(type==='number'){e.step=aria==='Stock'?'1':'0.01';e.inputMode='decimal';if(aria!=='Markup amount')e.min='0'}return e}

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

function makeRow(id){
  const r=document.createElement('div');r.className='row';
  const f={name:input('text','Item name'),cat:input('text','Category'),qty:input('number','Stock'),cost:input('number','Original price'),mk:input('number','Markup amount'),mode:document.createElement('select')};
  f.cat.setAttribute('list','cats');
  f.mode.setAttribute('aria-label','Markup type');f.mode.add(new Option('%','pct'));f.mode.add(new Option('₱','php'));
  const mk=document.createElement('span');mk.className='mk';mk.append(f.mode,f.mk);
  const price=document.createElement('div');price.className='price';
  const sale=document.createElement('button');sale.type='button';sale.className='sell primary';sale.textContent='Sell';
  sale.addEventListener('click',()=>openSale(id));
  const del=confirmButton('Delete',()=>{items.delete(id);write(id);render()});
  r.append(field('Item','wide',f.name),field('Category','',f.cat),field('Stock','',f.qty),field('Original ₱','',f.cost),field('Markup','',mk),price,sale,del);
  for(const k of ['name','cat','qty','cost','mk']){
    f[k].addEventListener('change',()=>{
      const it={...items.get(id)};
      if(k==='name'){if(!f[k].value.trim()){f[k].value=it.name;return}it.name=f[k].value.trim()}
      else if(k==='cat')it.cat=f[k].value.trim();
      else it[k]=k==='mk'?num(f[k].value):Math.max(0,num(f[k].value));
      items.set(id,it);write(id);render();
    });
  }
  f.mode.addEventListener('change',()=>{
    const it={...items.get(id)},p=profit(it);
    it.mode=f.mode.value;
    it.mk=it.mode==='php'?round(p):(num(it.cost)?round(p/it.cost*100):0);
    items.set(id,it);write(id);render();
  });
  return {el:r,f,price,sale};
}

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

// Put the rows in the chosen order, but never move them while one is being edited.
function order(){
  const list=$('list');
  if(list.contains(document.activeElement))return;
  const by=SORTS[$('sort').value];
  const els=[...items].sort((a,b)=>by(a[1],b[1])).map(([id])=>rows.get(id).el);
  if(els.some((el,i)=>list.children[i]!==el))list.append(...els);
}

function render(){
  const q=$('search').value.trim().toLowerCase();
  for(const [id,row] of rows)if(!items.has(id)){row.el.remove();rows.delete(id)}
  const sorted=[...items].sort((a,b)=>(a[1].created||0)-(b[1].created||0));
  let cost=0,total=0,shown=0;const cats=new Set();
  for(const [id,it] of sorted){
    let row=rows.get(id);
    if(!row){row=makeRow(id);rows.set(id,row);$('list').append(row.el)}
    for(const k in row.f){const e=row.f[k],v=String(it[k]??'');if(document.activeElement!==e&&e.value!==v)e.value=v}
    row.sale.disabled=num(it.qty)<1;row.sale.title=row.sale.disabled?'Out of stock':'';
    const gain=sell(it)-num(it.cost);
    row.price.textContent=peso(sell(it));
    const s=document.createElement('small');s.textContent=(gain<0?'Loss ':'Profit ')+peso(Math.abs(gain))+' each';if(gain<0)s.className='loss';row.price.append(s);
    const hit=!q||(it.name+' '+(it.cat||'')).toLowerCase().includes(q);
    row.el.style.display=hit?'':'none';if(hit)shown++;
    cost+=num(it.cost)*num(it.qty);total+=sell(it)*num(it.qty);
    if(it.cat)cats.add(it.cat);
  }
  order();
  $('sCount').textContent=items.size;$('sCost').textContent=peso(cost);$('sSell').textContent=peso(total);$('sProfit').textContent=peso(total-cost);
  $('cats').replaceChildren(...[...cats].map(c=>new Option(c)));
  const em=$('empty');
  if(!ready)return;
  em.hidden=shown>0;
  if(!items.size){
    em.textContent='No items yet. Add your first one above. ';
    const b=document.createElement('button');b.type='button';b.textContent='Or try 3 sample items';
    b.onclick=()=>{[['Coke 290ml (sample)','Drinks',24,15,'pct',20],['Lucky Me Pancit Canton (sample)','Noodles',40,14,'php',3],['Bear Brand 33g (sample)','Milk',30,11,'pct',18]].forEach(a=>addItem(...a))};
    em.append(b);
  }else em.textContent='No item matches your search.';
}

function addItem(name,cat,qty,cost,mode,mk){
  const id=newId();
  items.set(id,{name,cat,qty,cost,mode,mk,created:Date.now()});write(id);render();
}
function preview(){
  if($('cost').value===''){$('preview').textContent='';return}
  const it={cost:num($('cost').value),mk:num($('mk').value),mode:$('mode').value};
  $('preview').textContent='Selling price: '+peso(sell(it))+' (profit '+peso(profit(it))+' each)';
}
$('add').addEventListener('input',preview);
$('add').addEventListener('submit',e=>{
  e.preventDefault();
  if(!ready){$('status').textContent='Still loading your items. Try again in a moment.';return}
  const name=$('name').value.trim();if(!name){$('name').focus();return}
  addItem(name,$('cat').value.trim(),Math.max(0,num($('qty').value)),num($('cost').value),$('mode').value,num($('mk').value));
  const mode=$('mode').value,mk=$('mk').value,cat=$('cat').value;
  $('add').reset();$('mode').value=mode;$('mk').value=mk;$('cat').value=cat;
  preview();$('name').focus();
});
$('search').addEventListener('input',render);
// Remember the chosen order in this browser.
try{const v=localStorage.getItem('sari-sort');if(SORTS[v])$('sort').value=v}catch(e){}
$('sort').addEventListener('change',()=>{order();try{localStorage.setItem('sari-sort',$('sort').value)}catch(e){}});
$('list').addEventListener('focusout',()=>setTimeout(order));

// Selling. The server records the sale and lowers the stock together.
let selling;
const localSales=()=>JSON.parse(localStorage.getItem(SALES)||'[]');
function saleTotal(){
  const it=items.get(selling.item),n=num($('saleQty').value);
  $('saleTotal').textContent='Total: '+peso(sell(it)*n);
}
function openSale(item){
  const it=items.get(item);
  selling={id:newId(),item}; // Trying again reuses the id, so a sale is never counted twice.
  $('saleName').textContent=it.name;
  $('saleInfo').textContent=peso(sell(it))+' each, '+num(it.qty)+' in stock';
  $('saleQty').value=1;$('saleQty').max=Math.floor(num(it.qty));
  $('saleError').textContent='';saleTotal();
  $('sale').showModal();$('saleQty').select();
}
// Save earlier changes before a sale or undo, so an older stock count can't replace the new one.
async function settle(){
  while(busy)await new Promise(r=>setTimeout(r,50));
  if(pending.size)await flush();
  return !busy&&!pending.size;
}
// Returns the stock left.
async function saveSale(sale){
  if(useDb)return (await api('/api/sales',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sale)})).stock;
  const left=num(items.get(sale.item).qty)-sale.qty;
  localStorage.setItem(SALES,JSON.stringify([...localSales(),{...sale,sold:Date.now()}]));
  return left;
}
$('saleQty').addEventListener('input',saleTotal);
$('saleCancel').addEventListener('click',()=>$('sale').close());
$('sale').addEventListener('cancel',e=>{if($('saleOk').disabled)e.preventDefault()});
$('saleForm').addEventListener('submit',async e=>{
  e.preventDefault();
  if($('saleOk').disabled)return;
  const {id,item}=selling,qty=num($('saleQty').value);
  $('saleOk').disabled=$('saleCancel').disabled=true;$('saleError').textContent='';
  let sold=false;
  if(!await settle())$('saleError').textContent='Your last change is not saved yet. Try again in a moment.';
  else{
    busy=true;
    try{
      const it=items.get(item);
      const left=await saveSale({id,item,name:it.name,qty,price:sell(it),cost:num(it.cost)});
      items.set(item,{...it,qty:left});sold=true;
    }catch(e){$('saleError').textContent='Sale not saved: '+(e.status?e.message:useDb?'the database is not running. Try again.':'this browser could not save it.')}
    busy=false;
  }
  $('saleOk').disabled=$('saleCancel').disabled=false;
  if(!sold)return;
  if(useDb)flush();else write(item);
  $('sale').close();render();
  $('day').value=today();showDay();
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
  if(error){$('dNote').textContent=error;return}
  if(useDb)flush();else if(items.has(s.item))write(s.item);
  render();showDay();
}

// Daily sales summary
const today=()=>new Date().toLocaleDateString('en-CA');
async function showDay(){
  const day=$('day').value||today();$('day').value=day;
  const from=new Date(day+'T00:00'),to=new Date(from);to.setDate(to.getDate()+1);
  let list,note='';
  try{list=useDb?await api('/api/sales?from='+from.getTime()+'&to='+to.getTime()):localSales().filter(s=>s.sold>=from&&s.sold<to)}
  catch(e){list=[];note='The sales for this day could not be read. Choose the day again to retry.'}
  if($('day').value!==day)return; // Another day was chosen while this one loaded.
  const all={qty:0,total:0,profit:0},byItem=new Map();
  for(const s of list){
    const row=byItem.get(s.item)||{qty:0,total:0,profit:0};
    row.name=s.name;byItem.set(s.item,row);
    for(const t of [all,row]){t.qty+=s.qty;t.total+=s.qty*s.price;t.profit+=s.qty*(s.price-s.cost)}
  }
  $('dTotal').textContent=note?'–':peso(all.total);$('dProfit').textContent=note?'–':peso(round(all.profit));$('dQty').textContent=note?'–':all.qty;
  $('dNote').textContent=note||(list.length?'':'No sales on this day.');
  $('dMore').hidden=$('dEach').hidden=!list.length;
  $('dSales').replaceChildren(...[...list].reverse().map(s=>{
    const tr=document.createElement('tr'),time=new Date(s.sold).toLocaleTimeString('en-PH',{hour:'numeric',minute:'2-digit'});
    for(const v of [s.name,time,s.qty,peso(s.qty*s.price)])tr.insertCell().textContent=v;
    const undo=confirmButton('Undo',b=>undoSale(s,b));undo.title='Undo sale of '+s.name+' at '+time;
    tr.insertCell().append(undo);
    return tr;
  }));
  $('dList').replaceChildren(...[...byItem.values()].sort((a,b)=>b.total-a.total).map(r=>{
    const tr=document.createElement('tr');
    for(const v of [r.name,r.qty,peso(r.total),peso(round(r.profit))])tr.insertCell().textContent=v;
    return tr;
  }));
}
$('day').addEventListener('change',showDay);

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
$('import').addEventListener('click',()=>{if(ready)$('file').click()});
$('file').addEventListener('change',async()=>{
  const file=$('file').files[0];if(!file)return;
  let list;
  try{list=readBackup(await file.text())}
  catch(e){$('status').textContent='That file is not a valid backup. Nothing was changed.';return}
  finally{$('file').value=''}
  const same=list.filter(([id])=>items.has(id)).length;
  if(!confirm('Load '+list.length+' item(s)?'+(same?' This replaces the current details of '+same+' item(s) you already have.':'')))return;
  for(const [id,it] of list)items.set(id,it);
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
    $('empty').textContent='Items not loaded.';
    return;
  }
  $('nodb').hidden=useDb;
  ready=true;
  render();
  showDay();
}
load();
