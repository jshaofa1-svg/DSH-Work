const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let doc,base,bots=[],current='root',selected='root',dirty=false,loading=false;
const get=id=>doc.nodes.find(n=>n.id===id),children=()=>doc.nodes.filter(n=>n.parent===current);
const status=text=>$('#status').textContent=text;
const draftKey='dsh-work.editor.draft.v1';
function change(){dirty=true;try{localStorage.setItem(draftKey,JSON.stringify({base,doc}))}catch{status('本机草稿未保存，请导出 JSON')}$('#version').textContent='生效版本 '+base+' · 有未发布编辑'}
function enter(id){if(!get(id))return;current=id;selected=id;render()}
function board(){
  const items=children(),positions=new Map(items.map(n=>[n.id,n]));
  $('#board').style.width=Math.max(520,...items.map(n=>n.x+238))+'px';$('#board').style.height=Math.max(350,...items.map(n=>n.y+136))+'px';
  $('#nodes').innerHTML=items.map(n=>`<article tabindex="0" data-id="${esc(n.id)}" class="node ${n.id===selected?'active':''}" style="left:${Number(n.x)}px;top:${Number(n.y)}px"><strong>${esc(n.name)}</strong><small>${esc(bots.find(b=>b.id===n.bot)?.name||'未指定 Bot')}</small><button class="port in" aria-label="输入端"></button><button class="port out" aria-label="输出端"></button><button class="drill">进入子流程 →</button></article>`).join('');
  $('#lines').innerHTML=items.flatMap(n=>n.deps.filter(d=>positions.has(d)).map(d=>{
    const p=positions.get(d),x=p.x+200,y=p.y+44;return `<path d="M ${x} ${y} C ${x+64} ${y}, ${n.x-64} ${n.y+44}, ${n.x} ${n.y+44}" fill="none" stroke="#91a8ef" stroke-width="2"/>`;
  })).join('');
}
function fields(){
  const n=get(selected);if(!n)return;
  const options=(list,sel)=>list.map(x=>`<option value="${esc(x.id)}" ${sel.includes(x.id)?'selected':''}>${esc(x.name)}</option>`).join('');
  const peers=doc.nodes.filter(i=>i.parent===n.parent&&i.id!==n.id);
  $('#fields').innerHTML=`<label>节点名称<input data-k="name" value="${esc(n.name)}" ${/^(staff-|dept-)/.test(n.id)?'readonly':''}></label>
    <label>负责 Bot<select data-k="bot" ${n.id.startsWith('staff-')?'disabled':''}><option value="">未指定</option>${options(bots,[n.bot])}</select></label>
    ${[['input','输入物'],['output','输出物'],['gate','验收门禁 / 本层约束']].map(([k,l])=>`<label>${l}<textarea data-k="${k}">${esc(n[k])}</textarea></label>`).join('')}
    <label>前置依赖<select multiple data-k="deps">${options(peers,n.deps)}</select></label>
    <label>交接下一节点<select multiple data-k="next">${options(peers,peers.filter(i=>i.deps.includes(n.id)).map(i=>i.id))}</select></label>
    ${n.id==='root'?'':'<button id="down">进入子流程</button>'}
    ${n.id.startsWith("node-")?'<button id="removeNode">删除节点</button>':""}`;
}
function render(){
  const chain=[];let n=get(current);while(n){chain.unshift(n);n=get(n.parent)}
  $('#crumbs').innerHTML=chain.map((v,i)=>(i?' › ':'')+`<button data-enter="${esc(v.id)}" class="${v.id===current?'current':''}">${esc(v.name)}</button>`).join('');
  board();fields();
}
function importDoc(value){
  if(value?.schema!==1||!Array.isArray(value.nodes)||value.nodes.length>20000)throw Error('无效文件');
  const ids=new Map();for(const n of value.nodes){
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(n.id)||ids.has(n.id)||!Array.isArray(n.deps)||![n.x,n.y].every(Number.isFinite)||['name','bot','input','output','gate'].some(k=>typeof n[k]!=='string'))throw Error('节点格式错误');ids.set(n.id,n)
  }
  if(ids.get('root')?.parent!==null)throw Error('缺少总流程');
  for(const n of ids.values()){let p=n;const seen=new Set();while(p.id!=='root'){if(seen.has(p.id)||!ids.has(p.parent))throw Error('层级引用错误');seen.add(p.id);p=ids.get(p.parent)}}
  return value;
}
async function load(force=false){
  if(loading)return;loading=true;
  try{
    const res=await fetch('/api/current',{cache:'no-store'}),v=await res.json();if(!res.ok)throw Error(v.error);
    if(dirty&&!force){if(v.version!==base)status('生效版本已变化；请导出草稿并重载后合并。');return}
    if(doc&&v.version===base&&!force)return;
    const initial=!doc;base=v.version;doc=v.doc;bots=v.bots;dirty=false;
    if(initial){
      const d=JSON.parse(localStorage.getItem(draftKey)||'null');
      if(d&&d.base===base){doc=importDoc(d.doc);dirty=true}
      if(d&&d.base!==base)status('旧草稿基于另一版本，仍可从本机草稿恢复导出。');
      const dept='dept-'+decodeURIComponent(location.hash.slice(1));if(get(dept))current=dept;
    }
    if(!get(current))current='root';selected=current;
    $('#version').textContent='生效版本 '+base+(dirty?' · 已恢复草稿':'');render();
  }catch(e){status(e.message)}finally{loading=false}
}
$('#crumbs').onclick=e=>{if(e.target.dataset.enter)enter(e.target.dataset.enter)};
$('#constraints').onclick=()=>{selected=current;fields();board()};
$('#nodes').onclick=e=>{const el=e.target.closest('[data-id]');if(!el)return;if(e.target.closest('.drill'))enter(el.dataset.id);else{selected=el.dataset.id;fields();el.classList.add('active')}};
$('#nodes').onkeydown=e=>{if(e.target.dataset.id&&e.key==='Enter'){enter(e.target.dataset.id)}};
$('#fields').onclick=e=>{
  if(e.target.id==='down')enter(selected);
  if(e.target.id!=='removeNode'||!selected.startsWith('node-'))return;
  const removed=new Set([selected]);let size=0;
  while(size!==removed.size){size=removed.size;for(const n of doc.nodes)if(removed.has(n.parent))removed.add(n.id)}
  if(!confirm('从草稿删除节点及其子流程（'+removed.size+' 个节点）？'))return;
  doc.nodes=doc.nodes.filter(n=>!removed.has(n.id));
  for(const n of doc.nodes)n.deps=n.deps.filter(id=>!removed.has(id));
  selected=current;change();render();
};
$('#fields').oninput=e=>{
  const k=e.target.dataset.k;if(!k)return;const n=get(selected),values=e.target.multiple?[...e.target.selectedOptions].map(o=>o.value):e.target.value;
  if(k==='next'){for(const p of doc.nodes.filter(p=>p.parent===n.parent)){p.deps=p.deps.filter(id=>id!==n.id);if(values.includes(p.id))p.deps.push(n.id)}}
  else n[k]=values;change();board();
};
let drag;
$('#nodes').onpointerdown=e=>{
  const el=e.target.closest('.node');if(!el||e.target.closest('.drill,.in'))return;
  const n=get(el.dataset.id);selected=n.id;fields();
  drag={id:n.id,wire:!!e.target.closest('.out'),sx:e.clientX,sy:e.clientY,x:n.x,y:n.y};
  $('#nodes').setPointerCapture(e.pointerId);
};
$('#nodes').onpointermove=e=>{if(!drag||drag.wire)return;const n=get(drag.id);n.x=Math.max(8,Math.round(drag.x+e.clientX-drag.sx));n.y=Math.max(8,Math.round(drag.y+e.clientY-drag.sy));board()};
$('#nodes').onpointerup=e=>{
  if(!drag)return;const d=drag;drag=null;const n=get(d.id);
  if(d.wire){const to=document.elementFromPoint(e.clientX,e.clientY)?.closest('.in')?.closest('.node')?.dataset.id;if(to&&to!==n.id&&!get(to).deps.includes(n.id)){get(to).deps.push(n.id);change()}}
  else if(n.x!==d.x||n.y!==d.y)change();board();fields();
};
$('#nodes').onpointercancel=()=>{drag=null};
$('#add').onclick=()=>{const id='node-'+crypto.randomUUID();doc.nodes.push({id,parent:current,name:'新节点',bot:'',input:'',output:'',gate:'',deps:[],x:30+children().length%3*240,y:30+Math.floor(children().length/3)*125});selected=id;change();render();$('#fields input').select()};
$('#reload').onclick=()=>{if(!dirty||confirm('放弃当前草稿并载入生效版本？')){localStorage.removeItem(draftKey);load(true)}};
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>4*1024*1024)throw Error('文件过大');const value=importDoc(JSON.parse(await file.text()));doc=value;current=selected='root';change();render();status('已导入草稿，可复核后发布')}catch(err){status(err.message)}e.target.value=''};
$('#export').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));a.href=url;a.download='workflow.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('#publish').onclick=async()=>{
  try{const r=await fetch('/api/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({doc,base})});const v=await r.json();if(!r.ok)throw Error(v.error);dirty=false;localStorage.removeItem(draftKey);await load(true);status('已发布 '+v.version)}catch(e){status(e.message)}
};
window.addEventListener('hashchange',()=>{if(doc)enter(get('dept-'+location.hash.slice(1))?'dept-'+location.hash.slice(1):'root')});
load();setInterval(()=>{if(!document.hidden)load()},8000);
