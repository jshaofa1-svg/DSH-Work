import {types,normalize,createEdge,removeEdge} from './graph.js';
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let selectedEdge=null;
let doc,base,bots=[],current='root',selected='root',dirty=false,loading=false;
const get=id=>doc.nodes.find(n=>n.id===id),children=()=>doc.nodes.filter(n=>n.parent===current);
const status=text=>$('#status').textContent=text;
let zoom=1;
$('#zoom').onchange=e=>{zoom=Number(e.target.value);$('#board').style.zoom=zoom};
const draftKey='dsh-work.editor.draft.v1';
function change(){dirty=true;try{localStorage.setItem(draftKey,JSON.stringify({base,doc}))}catch{status('本机草稿未保存，请导出 JSON')}$('#version').textContent='生效版本 '+base+' · 有未发布编辑'}
function enter(id){if(!get(id))return;current=id;selectedEdge=null;selected=id;render()}
function board(){
  const items=children(),positions=new Map(items.map(n=>[n.id,n]));
  $('#board').style.width=Math.max(520,...items.map(n=>n.x+280))+'px';$('#board').style.height=Math.max(350,...items.map(n=>n.y+200))+'px';
  $('#nodes').innerHTML=items.map(n=>`<article tabindex="0" data-id="${esc(n.id)}" class="node type-${n.type} ${!selectedEdge&&n.id===selected?'active':''}" style="left:${Number(n.x)}px;top:${Number(n.y)}px"><small class="badge">${types[n.type]}${n.bot?" · Bot":""}</small><strong title="${esc(n.name)}">${esc(n.name)}</strong><button class="port in" aria-label="输入端"></button><button class="port out" aria-label="输出端"></button><button class="drill">进入子流程 →</button></article>`).join('');
  const paths=doc.edges.filter(e=>positions.has(e.from)&&positions.has(e.to));
  const channels=new Map(),placed=[];
  const markers='<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="none" stroke="#92aad4"/></marker></defs>';
  $('#lines').innerHTML=markers+paths.map(e=>{
    const a=positions.get(e.from),b=positions.get(e.to);
    const x1=a.x+201,y1=a.y+44,x2=b.x-2,y2=b.y+44;
    const pair=[a.id,b.id].sort().join(':');const index=channels.get(pair)||0;channels.set(pair,index+1);
    const shift=(index%2?1:-1)*Math.ceil(index/2)*45;
    const sameRow=Math.abs(y1-y2)<100;
    const detour=x2<x1+10&&sameRow?84:0;
    const bend=Math.max(42,Math.min(120,Math.abs(x2-x1)/3));
    const cy1=y1+shift+detour,cy2=y2+shift+detour;
    const d='M '+x1+' '+y1+' C '+(x1+bend)+' '+cy1+', '+(x2-bend)+' '+cy2+', '+x2+' '+y2;
    
    const label=Array.from(e.label||'交接');const short=label.length>13?label.slice(0,12).join('')+'…':label.join('');
    const w=Math.min(170,Math.max(42,Array.from(short).length*13+14));
    let x,y;
    for(const t of [.5,.4,.6,.32,.68,.23,.77,.15,.85,.5]){
      const u=1-t;
      x=u**3*x1+3*u*u*t*(x1+bend)+3*u*t*t*(x2-bend)+t**3*x2;
      y=u**3*y1+3*u*u*t*cy1+3*u*t*t*cy2+t**3*y2;
      if(items.some(n=>x+w/2>n.x-2&&x-w/2<n.x+202&&y+12>n.y&&y-12<n.y+96))continue;
      if(!placed.some(p=>Math.abs(p.y-y)<25&&Math.abs(p.x-x)<(p.w+w)/2+4))break;
    }
    placed.push({x,y,w});
    return `<g data-edge="${esc(e.id)}" tabindex="0" role="button" aria-label="${esc(e.label||'交接')}" class="edge ${e.id===selectedEdge?'picked':''}"><title>${esc(e.label)} · ${esc(e.condition)}</title><path class="hit" d="${d}"/><path class="route" d="${d}" marker-end="url(#arrow)"/><g transform="translate(${x} ${y})"><rect x="${-w/2}" y="-11" width="${w}" height="22" rx="10"/><text text-anchor="middle" dy="4">${esc(short)}</text></g></g>`;
  }).join('');
}
function selectEdge(id){
  selectedEdge=id;board();fields();
}
function connect(from,to){
  if(!from||!to||from===to)return;
  const edge=createEdge(from,to,{label:get(from).type==='decision'?'通过':'交接'});
  doc.edges.push(edge);change();selectEdge(edge.id);
}
function pickLine(e){
  const edge=e.target.closest('[data-edge]');if(edge)selectEdge(edge.dataset.edge);
}
$('#lines').onclick=pickLine;
$('#lines').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();pickLine(e)}};
function fields(){
  const edge=doc.edges.find(e=>e.id===selectedEdge);
  $('#inspectorTitle').textContent=edge?'连线设置':'节点设置';
  if(edge){
    $('#fields').innerHTML=`<p>${esc(get(edge.from).name)} → ${esc(get(edge.to).name)}</p>`+
      [['label','事件名称'],['condition','触发条件 / 交接规则'],['artifact','附带交付物']].map(([key,title])=>`<label>${title}<textarea data-edge-key="${key}">${esc(edge[key])}</textarea></label>`).join('')+
      '<button id="removeEdge">删除连线</button>';return;
  }
  const n=get(selected);if(!n)return;
  const options=(list,sel)=>list.map(x=>`<option value="${esc(x.id)}" ${sel.includes(x.id)?'selected':''}>${esc(x.name)}</option>`).join('');
  const peers=doc.nodes.filter(i=>i.parent===n.parent&&i.id!==n.id);
  $('#fields').innerHTML=`<label>节点类型<select data-k="type">${options(Object.entries(types).map(([id,name])=>({id,name})),[n.type])}</select></label><label>节点名称<input data-k="name" value="${esc(n.name)}" ${/^(staff-|dept-)/.test(n.id)?'readonly':''}></label>
    <label>负责 Bot<select data-k="bot" ${n.id.startsWith('staff-')?'disabled':''}><option value="">未指定</option>${options(bots,[n.bot])}</select></label>
    ${[['input','输入物'],['output','输出物'],['gate','验收门禁 / 本层约束']].map(([k,l])=>`<label>${l}<textarea data-k="${k}">${esc(n[k])}</textarea></label>`).join('')}
    <label>前置依赖<select multiple data-k="deps">${options(peers,n.deps)}</select></label>
    <label>交接下一节点<select id="edgeTarget"><option value="">选择节点</option>${options(peers,[])}</select></label>${peers.length?'<button id="addEdge">添加交接连线</button>':''}
    ${n.id==='root'?'':'<button id="down">进入子流程</button>'}
    ${n.id.startsWith("node-")?'<button id="removeNode">删除节点</button>':""}`;
}
function render(){
  const chain=[];let n=get(current);while(n){chain.unshift(n);n=get(n.parent)}
  $('#crumbs').innerHTML=chain.map((v,i)=>(i?' › ':'')+`<button data-enter="${esc(v.id)}" class="${v.id===current?'current':''}">${esc(v.name)}</button>`).join('');
  board();fields();
}
const importDoc=normalize;
async function load(force=false){
  if(loading)return;loading=true;
  try{
    const res=await fetch('/api/current',{cache:'no-store'}),v=await res.json();if(!res.ok)throw Error(v.error);
    if(dirty&&!force){if(v.version!==base)status('生效版本已变化；请导出草稿并重载后合并。');return}
    if(doc&&v.version===base&&!force)return;
    const initial=!doc;base=v.version;doc=normalize(v.doc);selectedEdge=null;bots=v.bots;dirty=false;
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
$('#constraints').onclick=()=>{selectedEdge=null;selected=current;fields();board()};
$('#nodes').onclick=e=>{const el=e.target.closest('[data-id]');if(!el)return;if(e.target.closest('.drill'))enter(el.dataset.id);else{selectedEdge=null;selected=el.dataset.id;fields();board()}};
$('#nodes').onkeydown=e=>{if(e.target.dataset.id&&e.key==='Enter'){enter(e.target.dataset.id)}};
$('#fields').onclick=e=>{
  if(e.target.id==='removeEdge'){removeEdge(doc,selectedEdge);selectedEdge=null;selected=current;change();render();return}
  if(e.target.id==='addEdge'){connect(selected,$('#edgeTarget').value);return}
  if(e.target.id==='down')enter(selected);
  if(e.target.id!=='removeNode'||!selected.startsWith('node-'))return;
  const removed=new Set([selected]);let size=0;
  while(size!==removed.size){size=removed.size;for(const n of doc.nodes)if(removed.has(n.parent))removed.add(n.id)}
  if(!confirm('从草稿删除节点及其子流程（'+removed.size+' 个节点）？'))return;
  doc.edges=doc.edges.filter(e=>!removed.has(e.from)&&!removed.has(e.to));
  doc.nodes=doc.nodes.filter(n=>!removed.has(n.id));
  for(const n of doc.nodes)n.deps=n.deps.filter(id=>!removed.has(id));
  selected=current;change();render();
};
$('#fields').oninput=e=>{
  if(e.target.dataset.edgeKey){
    const edge=doc.edges.find(e=>e.id===selectedEdge);edge[e.target.dataset.edgeKey]=e.target.value;change();board();return;
  }
  const k=e.target.dataset.k;if(!k)return;const n=get(selected),values=e.target.multiple?[...e.target.selectedOptions].map(o=>o.value):e.target.value;
  if(k==='deps'){
    const wanted=new Set(values);
    for(const edge of doc.edges.slice())if(edge.kind==='dependency'&&edge.to===n.id&&!wanted.has(edge.from))removeEdge(doc,edge.id);
    for(const id of wanted)if(!n.deps.includes(id)){n.deps.push(id);doc.edges.push(createEdge(id,n.id,{kind:'dependency',label:'前置完成'}))}
  } else n[k]=values;
  change();board();
};
let drag;
$('#nodes').onpointerdown=e=>{
  const el=e.target.closest('.node');if(!el||e.target.closest('.drill,.in'))return;
  const n=get(el.dataset.id);selectedEdge=null;selected=n.id;fields();
  drag={id:n.id,wire:!!e.target.closest('.out'),sx:e.clientX,sy:e.clientY,x:n.x,y:n.y};
  $('#nodes').setPointerCapture(e.pointerId);
};
$('#nodes').onpointermove=e=>{if(!drag||drag.wire)return;const n=get(drag.id);n.x=Math.max(8,Math.round(drag.x+(e.clientX-drag.sx)/zoom));n.y=Math.max(8,Math.round(drag.y+(e.clientY-drag.sy)/zoom));board()};
$('#nodes').onpointerup=e=>{
  if(!drag)return;const d=drag;drag=null;const n=get(d.id);
  if(d.wire){const to=document.elementFromPoint(e.clientX,e.clientY)?.closest('.in')?.closest('.node')?.dataset.id;if(to&&to!==n.id){connect(n.id,to);return}}
  else if(n.x!==d.x||n.y!==d.y)change();board();fields();
};
$('#nodes').onpointercancel=()=>{drag=null};
$('#add').onclick=()=>{const id='node-'+crypto.randomUUID();doc.nodes.push({id,parent:current,type:$('#newType').value,name:'新'+types[$('#newType').value],bot:'',input:'',output:'',gate:'',deps:[],x:30+children().length%3*240,y:30+Math.floor(children().length/3)*125});selectedEdge=null;selected=id;change();render();$('#fields input').select()};
$('#reload').onclick=()=>{if(!dirty||confirm('放弃当前草稿并载入生效版本？')){localStorage.removeItem(draftKey);load(true)}};
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>4*1024*1024)throw Error('文件过大');const value=importDoc(JSON.parse(await file.text()));doc=value;selectedEdge=null;current=selected='root';change();render();status('已导入草稿，可复核后发布')}catch(err){status(err.message)}e.target.value=''};
$('#export').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));a.href=url;a.download='workflow.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('#publish').onclick=async()=>{
  try{const r=await fetch('/api/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({doc,base})});const v=await r.json();if(!r.ok)throw Error(v.error);dirty=false;localStorage.removeItem(draftKey);await load(true);status('已发布 '+v.version)}catch(e){status(e.message)}
};
window.addEventListener('hashchange',()=>{if(doc)enter(get('dept-'+location.hash.slice(1))?'dept-'+location.hash.slice(1):'root')});
load();setInterval(()=>{if(!document.hidden)load()},8000);
