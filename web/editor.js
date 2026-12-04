import {mountProfileEditor} from './profiles.js';
import {mountAI} from './ai.js';
import {anchors,anchorPoint,route,arrange} from './routes.js';
import {attachCamera,frameNodes} from './camera.js';
import {types,normalize,syncBoundaries,connectBoundaries,createEdge,removeEdge,removeNode,clearLevel} from './graph.js';
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let ai,selectedEdge=null;
let sections=[],viewing='',savedView=null,versionKey='',lastWarning='';
let doc,base,bots=[],current='root',selected='root',dirty=false,loading=false;
const get=id=>doc.nodes.find(n=>n.id===id),children=()=>doc.nodes.filter(n=>n.parent===current);
const status=text=>$('#status').textContent=text;
const vp=$('#viewport'), library=$('#library'), inspector=$('#inspector');
const camera=attachCamera(vp,$('#board'),$('#zoom'),()=>clearSelection());
function showLibrary(open){
  library.hidden=!open;
  $('#libraryToggle').textContent=open?'收起组件':'展开组件';
  $('#libraryToggle').setAttribute('aria-expanded',String(open));
}
function inspect(){
  if(vp.clientWidth<=620)showLibrary(false);
  inspector.hidden=false;
}
function clearSelection(){
  inspector.hidden=true;selectedEdge=null;selected=null;
  if(doc)board();
}
function visibleBox(){
  // Insets affect framing and insertion only. The canvas always keeps the whole viewport.
  const pad=20, top=$('#toolbar').getBoundingClientRect().bottom+pad;
  const bottomDrawer=!inspector.hidden&&vp.clientWidth<=620;
  const bottom=bottomDrawer?inspector.getBoundingClientRect().top:vp.clientHeight;
  let left=library.hidden?pad:library.getBoundingClientRect().right+pad;
  let right=inspector.hidden||bottomDrawer?vp.clientWidth-pad:inspector.getBoundingClientRect().left-pad;
  if(right-left<120){left=pad;right=vp.clientWidth-pad}
  return {x:left,y:top,width:Math.max(1,right-left),height:Math.max(1,bottom-top-pad)};
}
function fit(actual=false){if(doc)camera.set(frameNodes(children(),visibleBox(),actual))}
$('#libraryToggle').onclick=()=>{
  if(library.hidden&&vp.clientWidth<=620)inspector.hidden=true;
  showLibrary(library.hidden);
};
showLibrary(vp.clientWidth>620);
$('#closeInspector').onclick=()=>{inspector.hidden=true};
$('#fit').onclick=()=>fit();
$('#zoom').onclick=()=>fit(true);
$('#fullscreen').onclick=async()=>{
  try{
    if(document.fullscreenElement)await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  }catch(error){
    status('浏览器拒绝了原生全屏请求（'+error.message+'）。可使用浏览器菜单进入全屏。');
  }
};
document.addEventListener('fullscreenchange',()=>{
  const full=!!document.fullscreenElement;
  $('#fullscreen').textContent=full?'退出全屏':'全屏';
  $('#fullscreen').setAttribute('aria-pressed',String(full));
});
if(window!==window.parent){$('#standalone').href=location.href;$('#standalone').hidden=false}
document.addEventListener('pointerdown',e=>{if(!e.target.closest('#actions'))$('#actions').open=false});
const draftKey='dsh-work.editor.draft.v1';
let undoStack=[],redoStack=[],lastSnapshot='',publishedSnapshot='';
function draftState(){
  dirty=JSON.stringify(doc)!==publishedSnapshot;
  try{if(dirty)localStorage.setItem(draftKey,JSON.stringify({base,doc}));else localStorage.removeItem(draftKey)}
  catch{status('本机草稿未保存，请导出 JSON')}
  $('#version').textContent='生效版本 '+base+(dirty?' · 有未发布编辑':'');
  $('#draftDot').hidden=!dirty;
  controls();
}
function change(){
  syncBoundaries(doc);
  const next=JSON.stringify(doc);
  if(lastSnapshot&&next!==lastSnapshot){undoStack.push(lastSnapshot);if(undoStack.length>40)undoStack.shift();redoStack=[]}
  lastSnapshot=next;draftState();
}
function historyStep(redo){
  if(viewing)return;
  const from=redo?redoStack:undoStack,to=redo?undoStack:redoStack;
  if(!from.length)return;
  to.push(lastSnapshot);lastSnapshot=from.pop();doc=JSON.parse(lastSnapshot);
  if(!get(current))current='root';
  clearSelection();render();draftState();
}
$('#undo').onclick=()=>historyStep(false);$('#redo').onclick=()=>historyStep(true);
document.addEventListener('keydown',e=>{
  if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='z'&&!viewing&&!e.isComposing&&!e.target.closest('input,textarea,[contenteditable=true]')){
    e.preventDefault();historyStep(e.shiftKey)
  }
});
function clearCanvas(eventsOnly){
  if(viewing||!doc)return;
  const next=structuredClone(doc),impact=clearLevel(next,current,eventsOnly);
  if(!impact){status(eventsOnly?'本层没有事件节点':'本层没有节点');return}
  if(!confirm('清理「'+get(current).name+'」的 '+impact.direct+' 个'+(eventsOnly?'事件':'节点')+'？'+(eventsOnly?'保留并上移子节点 '+impact.promoted:'包含子节点 '+impact.nested)+' 个，关联连线 '+impact.edges+' 条。可撤销，发布后生效。'))return;
  doc=next;clearSelection();change();render();$('#actions').open=false;
}
$('#clearAll').onclick=()=>clearCanvas(false);$('#clearEvents').onclick=()=>clearCanvas(true);
$('#arrange').onclick=()=>{if(doc&&!viewing){arrange(children().filter(n=>n.type!=='boundary'),doc.edges);change();board();fit();$('#actions').open=false}};
$('#connectLevels').onclick=()=>{
  if(!doc||viewing)return;
  const next=structuredClone(doc),count=connectBoundaries(next);
  if(!count){status('跨层首尾已连接');return}
  if(!confirm('将自动补齐 '+count+' 条上级入口与返回出口连线，作为未发布草稿，可撤销。继续？'))return;
  doc=next;change();render();status('已补齐 '+count+' 条跨层连线，发布后生效');$('#actions').open=false;
};
$('#lineStyle').onclick=()=>{if(doc&&!viewing){doc.lineStyle=doc.lineStyle==='orthogonal'?'curve':'orthogonal';change();board()}};
function enter(id){if(!doc||!get(id))return;current=id;selectedEdge=null;selected=null;inspector.hidden=true;render();fit()}
function returnParent(id){
  const n=get(id);if(n?.type!=='boundary')return;
  current=n.parent;current=get(current)?.parent||'root';selected=null;selectedEdge=n.boundary.edgeId;
  inspector.hidden=true;render();fit();
}
let pendingBoard=0;
function scheduleBoard(){
  if(!pendingBoard)pendingBoard=requestAnimationFrame(board);
}
function board(){
  cancelAnimationFrame(pendingBoard);pendingBoard=0;
  const items=children(),positions=new Map(items.map(n=>[n.id,n]));
  $('#board').style.width=Math.max(520,...items.map(n=>n.x+280))+'px';$('#board').style.height=Math.max(350,...items.map(n=>n.y+200))+'px';
  $('#nodes').innerHTML=items.map(n=>`<article tabindex="0" data-id="${esc(n.id)}" class="node type-${n.type} ${n.type==='boundary'?'boundary-'+n.boundary.direction:''} ${!selectedEdge&&n.id===selected?'active':''}" style="left:${Number(n.x)}px;top:${Number(n.y)}px"><small class="badge">${n.type==='boundary'?(n.boundary.direction==='in'?'上级入口 IN':'返回出口 OUT'):types[n.type]}${n.bot?" · Bot":""}</small><strong title="${esc(n.name)}">${esc(n.name)}</strong>${Object.entries(anchors).map(([k,[x,y]])=>`<button class="port" data-port="${k}" aria-label="连接位 ${k.toUpperCase()}" style="left:${100*x}%;top:${100*y}%"></button>`).join('')}<button class="drill">${n.type==='boundary'?'返回上级 ↗':'进入子流程 →'}</button>${!viewing&&!selectedEdge&&selected===n.id&&n.type!=='boundary'?'<button class="delete-node" title="删除节点" aria-label="删除节点">×</button>':''}</article>`).join('');
  const paths=doc.edges.filter(e=>positions.has(e.from)&&positions.has(e.to));
  const channels=new Map(),placed=[];
  const used=[];
  const markers='<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="none" stroke="context-stroke"/></marker></defs>';
  $('#lines').innerHTML=markers+paths.map(e=>{
    const a=positions.get(e.from),b=positions.get(e.to);
    const pair=[a.id,b.id].sort().join(':');const index=channels.get(pair)||0;channels.set(pair,index+1);
    const shift=(index%2?1:-1)*Math.ceil(index/2)*45;
    const {d,pointAt}=route(a,b,e,doc.lineStyle,used,shift,items);
    const label=Array.from(e.label||'交接');const short=label.length>13?label.slice(0,12).join('')+'…':label.join('');
    const w=Math.min(170,Math.max(42,Array.from(short).length*13+14));
    let x,y;
    for(const t of [.5,.4,.6,.32,.68,.23,.77,.15,.85,.5]){
      ({x,y}=pointAt(t));
      if(items.some(n=>x+w/2>n.x-2&&x-w/2<n.x+202&&y+12>n.y&&y-12<n.y+96))continue;
      if(!placed.some(p=>Math.abs(p.y-y)<25&&Math.abs(p.x-x)<(p.w+w)/2+4))break;
    }
    placed.push({x,y,w});
    return `<g data-edge="${esc(e.id)}" data-from="${esc(e.from)}" data-to="${esc(e.to)}" data-return="${/打回|退回|驳回|拒绝|reject|return/i.test(e.label)}" tabindex="0" role="button" aria-label="${esc(e.label||'交接')}" class="edge ${e.id===selectedEdge?'picked':''}"><title>${esc(e.label)} · ${esc(e.condition)}</title><path class="hit" d="${d}"/><path class="route" d="${d}" marker-end="url(#arrow)"/><g transform="translate(${x} ${y})"><rect x="${-w/2}" y="-11" width="${w}" height="22" rx="10"/><text text-anchor="middle" dy="4">${esc(short)}</text></g></g>`;
  }).join('');
  highlightEdges(hoverNode||(!selectedEdge&&selected));
}
let hoverNode=null;
function highlightEdges(id){
  for(const el of $('#lines').querySelectorAll('[data-edge]')){
    const {from,to}=el.dataset;
    el.dataset.direction=!id||id===current?'':from===id?'out':to===id?'in':'dim';
  }
}
$('#nodes').addEventListener('pointerover',e=>{hoverNode=e.target.closest('.node')?.dataset.id;highlightEdges(hoverNode||(!selectedEdge&&selected))});
$('#nodes').addEventListener('pointerout',e=>{hoverNode=e.relatedTarget?.closest?.('.node')?.dataset.id;highlightEdges(hoverNode||(!selectedEdge&&selected))});
function selectEdge(id){
  selectedEdge=id;inspect();board();fields();controls();
}
function connect(from,to,ports={}){
  if(viewing||!from||!to||from===to)return;
  if(get(from)?.boundary?.direction==='out'||get(to)?.boundary?.direction==='in'){
    status('上级入口只能向本层出线，返回上级出口只能接收本层进线');return;
  }
  const edge=createEdge(from,to,{label:get(from).type==='decision'?'通过':'交接',...ports});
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
  const n=get(selected);if(!n){$('#fields').replaceChildren();return}
  if(n.type==='boundary'){
    const parent=doc.edges.find(e=>e.id===n.boundary.edgeId);
    const links=doc.edges.filter(e=>e.from===n.id||e.to===n.id);
    $('#inspectorTitle').textContent=n.boundary.direction==='in'?'上级入口':'返回上级出口';
    $('#fields').innerHTML=`<p>${esc(n.name)}</p><p>上级事件：${esc(parent?.label||'已移除')}</p>`+
      `<p>本层连接：${links.length} 条</p><button id="returnParent">返回上级 ↗</button>`;
    return;
  }
  const options=(list,sel)=>list.map(x=>`<option value="${esc(x.id)}" ${sel.includes(x.id)?'selected':''}>${esc(x.name)}</option>`).join('');
  const peers=doc.nodes.filter(i=>i.parent===n.parent&&i.id!==n.id);
  const outgoing=doc.edges.filter(e=>e.from===n.id);
  const cross=doc.edges.filter(e=>(e.from===n.id&&get(e.to)?.type==='boundary')||(e.to===n.id&&get(e.from)?.type==='boundary'));
  const ports=doc.nodes.filter(i=>i.parent===n.id&&i.type==='boundary');
  const preview=cross.length||ports.length?'<div class="cross-preview"><strong>跨层上下游</strong>'+
    cross.map(e=>`<p>${esc(get(e.from)?.name)} → [${esc(e.label||'交接')}] → ${esc(get(e.to)?.name)}</p>`).join('')+
    ports.map(p=>`<p>${esc(p.name)} · 本层连接 ${doc.edges.filter(e=>e.from===p.id||e.to===p.id).length} 条</p>`).join('')+'</div>':'';
  $('#fields').innerHTML=preview+`<label>节点类型<select data-k="type">${options(Object.entries(types).filter(([id])=>id!=='boundary').map(([id,name])=>({id,name})),[n.type])}</select></label><label>节点名称<input data-k="name" value="${esc(n.name)}" ${/^(staff-|dept-)/.test(n.id)?'readonly':''}></label>
    <label>负责 Bot<select data-k="bot" ${n.id.startsWith('staff-')?'disabled':''}><option value="">未指定</option>${options(bots,[n.bot])}</select></label>
    ${[['input','输入物'],['output','输出物'],['gate','验收门禁 / 本层约束']].map(([k,l])=>`<label>${l}<textarea data-k="${k}">${esc(n[k])}</textarea></label>`).join('')}
    <label>前置依赖<select multiple data-k="deps">${options(peers,n.deps)}</select></label>
    <label>交接下一节点<select id="edgeTarget"><option value="">选择节点</option>${options(peers,[])}</select></label>${peers.length?'<button id="addEdge">添加交接连线</button>':''}
    ${outgoing.map(e=>`<button class="edit-link" data-edit-edge="${esc(e.id)}">${esc(e.label||'交接')} → ${esc(get(e.to)?.name)}</button>`).join('')}
    ${n.id==='root'?'':'<button id="down">进入子流程</button>'}
    ${n.id!=='root'?'<button id="removeNode">删除节点</button>':""}`;
  mountProfileEditor($('#fields'),{node:n,readOnly:!!viewing,onChange:()=>change()});
}
function hierarchy(){
  const main=bots.find(b=>b.primary),primary=main&&doc.nodes.find(n=>n.bot===main.id&&n.id.startsWith('staff-'));
  const parentOf=n=>n===primary?'root':n.parent;
  const levels=new Map();
  for(const n of doc.nodes){if(n.type==='boundary')continue;const p=parentOf(n);if(!levels.has(p))levels.set(p,[]);levels.get(p).push(n)}
  const label=n=>n===primary?n.name+' · 主 Bot':n.name;
  const rows=[],stack=[[get('root'),1]];
  while(stack.length){const [n,depth]=stack.pop();rows.push({n,depth});
    const children=(levels.get(n.id)||[]).filter(v=>levels.has(v.id)||v.id===current);
    if(n.id==='root'&&primary){children.sort((a,b)=>Number(b===primary)-Number(a===primary))}
    for(let i=children.length-1;i>=0;i--)stack.push([children[i],depth+1])
  }
  $('#levels').innerHTML=rows.map(({n,depth})=>`<option value="${esc(n.id)}" ${n.id===current?'selected':''}>${'　'.repeat(Math.min(depth-1,8))}L${depth} · ${esc(label(n))}</option>`).join('');
  const chain=[];let n=get(current);while(n){chain.unshift({...n,name:label(n)});n=get(parentOf(n))}
  return chain;
}
$('#levels').onchange=e=>{enter(e.target.value);$('#actions').open=false};
function render(){
  showScope();
  const chain=hierarchy();
  $('#crumbs').innerHTML=chain.map((v,i)=>(i?' › ':'')+`<button data-enter="${esc(v.id)}" class="${v.id===current?'current':''}">${esc(v.name)}</button>`).join('');
  $('#crumbs').scrollLeft=$('#crumbs').scrollWidth;
  board();fields();controls();
}
const importDoc=normalize;
const rosterGroups=new Set();
function rosterPanel(){
  const query=$('#searchRoster').value.trim().toLocaleLowerCase();
  $('#count').textContent=String(bots.length);
  const person=b=>`<button data-bot="${esc(b.id)}" draggable="${!viewing}" ${viewing?'disabled':''}>${esc(b.name)}${b.primary?' · 主 Bot':''}</button>`;
  const pinned=bots.filter(b=>b.primary&&(b.name+' 主 Bot').toLocaleLowerCase().includes(query)).map(person).join('');
  $('#roster').innerHTML=(pinned+[...sections,{id:null,name:'未分组'}].map(group=>{
    const people=bots.filter(b=>!b.primary&&(b.section||null)===group.id&&(b.name+' '+group.name).toLocaleLowerCase().includes(query));
    if(!people.length)return '';
    return `<details data-group="${esc(group.id||'')}" ${query||rosterGroups.has(group.id||'')?'open':''}><summary>${esc(group.name)} · ${people.length}</summary>`+
      people.map(person).join('')+'</details>';
  }).join(''))||'没有匹配员工';
}
function showScope(){
  if(!doc)return;
  const scope=doc.scope||{type:'company',targetIds:[]},type=$('#scopeType');
  type.value=scope.type;
  $('#scopeTargetsWrap').hidden=!['section','bot'].includes(scope.type);
  $('#roomIdsWrap').hidden=scope.type!=='room';
  const choices=scope.type==='section'?sections:scope.type==='bot'?bots:[];
  $('#scopeTargets').innerHTML=choices.map(x=>`<option value="${esc(x.id)}" ${scope.targetIds.includes(x.id)?'selected':''}>${esc(x.name)}</option>`).join('');
  $('#roomIds').value=scope.type==='room'?scope.targetIds.join(', '):'';
  $('#roomIds').placeholder=scope.type==='room'?'暂无群聊，新建后自动同步':'';
  const names=scope.targetIds.map(id=>choices.find(x=>x.id===id)?.name||id);
  $('#scopeSummary').textContent='当前方案应用：'+({company:'全公司',section:'部门',bot:'员工 Bot',room:'群聊'}[scope.type])+(names.length?' · '+names.join('、'):'');
}
function setScope(){
  if(!doc||viewing)return;
  const type=$('#scopeType').value;
  const targetIds=type==='company'?[]:type==='room'?$('#roomIds').value.split(/[,，\s]+/).filter(Boolean):[...$('#scopeTargets').selectedOptions].map(x=>x.value);
  if(type!=='company'&&!targetIds.length){status('请先选择或填写方案生效目标');return}
  doc.scope={type,targetIds};change();showScope();
}
$('#scopeType').onchange=()=>{
  const type=$('#scopeType').value;
  if(type==='company'){setScope();return}
  const choices=type==='section'?sections:type==='bot'?bots:[];
  $('#scopeTargetsWrap').hidden=!['section','bot'].includes(type);
  $('#roomIdsWrap').hidden=type!=='room';
  $('#scopeTargets').innerHTML=choices.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
  if(choices.length)$('#scopeTargets').options[0].selected=true;
  if(type==='room'){$('#roomIds').value='';$('#roomIds').focus()}
  setScope();
};
$('#scopeTargets').onchange=setScope;
$('#roomIds').onchange=setScope;
$('#roster').addEventListener('toggle',e=>{
  if(e.target.matches('details')&&!$('#searchRoster').value){const id=e.target.dataset.group;if(e.target.open)rosterGroups.add(id);else rosterGroups.delete(id)}
},true);
$('#searchRoster').oninput=rosterPanel;
function addNode(type,bot=null,point=null){
  if(viewing||!doc)return;
  inspect();
  const box=visibleBox(),start=camera.world(box.x,box.y);
  const items=children(), fits=(x,y)=>!items.some(n=>Math.abs(n.x-x)<210&&Math.abs(n.y-y)<108);
  if(!point){
    for(let y=start.y;y<=start.y+Math.max(0,box.height/camera.scale-96)&&!point;y+=112){
      for(let x=start.x;x<=start.x+Math.max(0,box.width/camera.scale-200);x+=215){if(fits(x,y)){point={x,y};break}}
    }
    point??=start;
  }
  const id='node-'+crypto.randomUUID();
  doc.nodes.push({id,parent:current,type,name:bot?.name||'新'+types[type],bot:bot?.id||'',input:'',output:'',gate:'',deps:[],
    x:Math.round(point.x),y:Math.round(point.y)});
  selectedEdge=null;selected=id;change();render();
}
$('.components').onclick=e=>{if(e.target.dataset.add)addNode(e.target.dataset.add)};
$('#roster').onclick=e=>{const b=bots.find(b=>b.id===e.target.dataset.bot);if(b)addNode('actor',b)};
$('#roster').ondragstart=e=>{if(e.target.dataset.bot)e.dataTransfer.setData('application/x-dsh-bot',e.target.dataset.bot)};
$('#viewport').ondragover=e=>{if(!viewing&&e.dataTransfer.types.includes('application/x-dsh-bot'))e.preventDefault()};
$('#viewport').ondrop=e=>{e.preventDefault();const bot=bots.find(b=>b.id===e.dataTransfer.getData('application/x-dsh-bot'));if(bot)addNode('actor',bot,camera.world(e.clientX,e.clientY))};
function controls(){
  for(const el of document.querySelectorAll('#scopeType,#scopeTargets,#roomIds'))el.disabled=!!viewing||!doc;
  ai?.refresh();
  $('#undo').disabled=!!viewing||!undoStack.length;$('#redo').disabled=!!viewing||!redoStack.length;
  $('#restoreVersion').hidden=!viewing;$('#draftDot').hidden=!dirty||!!viewing;
  $('#lineStyle').textContent=doc?.lineStyle==='orthogonal'?'折线':'弧线';
  for(const el of document.querySelectorAll('[data-add],#publish,#import,#arrange,#connectLevels,#clearAll,#clearEvents,#lineStyle'))el.disabled=!!viewing||(!doc&&el.id!=='import');
  $('#export').disabled=!doc;
  if(viewing)for(const el of document.querySelectorAll('#fields input,#fields textarea,#fields select,#fields button:not(#down):not(.edit-link)'))el.disabled=true;
}
async function request(url){
  const res=await fetch(url,{cache:'no-store'});const v=await res.json();
  if(!res.ok)throw Error(v.error||'请求失败 '+res.status);return v;
}
async function historyMenu(){
  const v=await request('/api/versions'),key=JSON.stringify(v.versions);
  if(versionKey!==key){versionKey=key;$('#history').innerHTML='<option value="">当前生效流程</option>'+
    v.versions.map(id=>`<option value="${esc(id)}">历史方案 · ${esc(new Date(Number(id.split('-')[0])).toLocaleString('zh-CN'))}</option>`).join('');$('#history').value=viewing}
  $('#deleteVersion').hidden=!viewing||!v.deletable.includes(viewing);
  $('#clearHistory').disabled=!v.deletable.length;
  $('#clearHistory').textContent='一键删除未应用的历史版本（'+v.deletable.length+'）';
}
$('#clearHistory').onclick=async()=>{
  let count;
  try{count=(await request('/api/versions')).deletable.length}catch(error){status(error.message);return}
  if(!count){status('没有可删除的历史版本');return}
  if(!confirm('永久删除 '+count+' 个未应用的历史版本及磁盘文件？正在应用的方案会保留。'))return;
  try{
    const r=await fetch('/api/versions/clear',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirmation:'delete-unused-history'})});
    const value=await r.json();if(!r.ok)throw Error(value.error||'删除失败');
    versionKey='';viewing='';$('#history').value='';
    if(savedView){({doc,current,dirty,selected,selectedEdge}=savedView);savedView=null}
    render();fit();await historyMenu();status('已删除 '+value.deleted+' 个未应用的历史版本');
  }catch(error){status(error.message)}
};
$('#deleteVersion').onclick=async()=>{
  const id=viewing;
  if(!id||!confirm('永久删除历史版本 '+id+'？该版本的流程和 SOP 文件将从磁盘移除。'))return;
  try{
    const r=await fetch('/api/version/delete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,confirm:id})});
    const value=await r.json();if(!r.ok)throw Error(value.error||'删除失败');
    versionKey='';viewing='';$('#history').value='';$('#deleteVersion').hidden=true;
    if(savedView){({doc,current,dirty,selected,selectedEdge}=savedView);savedView=null}
    render();fit();await historyMenu();status('历史版本已从磁盘删除');
  }catch(error){status(error.message)}
};
$('#history').onfocus=()=>historyMenu().catch(e=>status(e.message));
$('#history').onchange=async e=>{
  const id=e.target.value;
  try{
    if(!id){if(savedView){({doc,current,dirty,selected,selectedEdge}=savedView);savedView=null}viewing='';$('#sop').href='/api/sop';render();fit();rosterPanel();await load();status('已返回当前生效流程');$('#version').textContent='生效版本 '+base+(dirty?' · 有未发布编辑':'');return}
    const v=await request('/api/version?id='+encodeURIComponent(id));
    if(!viewing)savedView={doc,current,dirty,selected,selectedEdge};
    viewing=id;doc=normalize(v.doc);current=selected='root';selectedEdge=null;inspector.hidden=true;$('#version').textContent='历史版本 '+id+' · 只读';$('#sop').href='/api/sop?id='+encodeURIComponent(id);render();fit();rosterPanel();status('正在查看已发布流程')
    await historyMenu();
  }catch(err){e.target.value=viewing;status(err.message)}finally{controls()}
};
$('#restoreVersion').onclick=()=>{
  if(!viewing||!savedView||!confirm('把这个历史版本复制到当前草稿？发布前可以撤销。'))return;
  viewing='';savedView=null;$('#history').value='';$('#sop').href='/api/sop';selectedEdge=null;current=selected='root';change();render();rosterPanel();fit();
};
async function load(force=false,fresh=false){
  if(loading)return;loading=true;
  try{
    const v=await request('/api/current'+(fresh?'?refresh=1':''));
    bots=v.bots;sections=v.sections;rosterPanel();
    lastWarning=v.warning||'';$('#retry').hidden=!lastWarning;
    if(lastWarning)status(lastWarning);else if(fresh)status('名册已刷新 · '+bots.length+' 位员工');
    if(viewing)return;
    if(dirty&&!force){if(v.version!==base)status('生效版本已变化，请导出草稿并重载后合并。');return}
    if(doc&&v.version===base&&!force)return;
    const initial=!doc;base=v.version;doc=normalize(v.doc);if(selectedEdge&&!doc.edges.some(e=>e.id===selectedEdge))selectedEdge=null;dirty=false;
    publishedSnapshot=JSON.stringify(doc);undoStack=[];redoStack=[];
    if(initial){
      try{const d=JSON.parse(localStorage.getItem(draftKey)||'null');
        if(d&&d.base===base){doc=importDoc(d.doc);dirty=true}
        if(d&&d.base!==base)status('保留了旧版本草稿，当前显示已发布流程。')
      }catch{status('本机草稿无法解析，已载入生效流程。')}
      const dept='dept-'+decodeURIComponent(location.hash.slice(1));if(get(dept))current=dept;
    }
    lastSnapshot=JSON.stringify(doc);if(dirty&&lastSnapshot!==publishedSnapshot)undoStack.push(publishedSnapshot);
    if(!get(current))current='root';
    if(!get(selected)&&!selectedEdge){selected=null;inspector.hidden=true}
    $('#version').textContent='生效版本 '+base+(dirty?' · 已恢复草稿':'');render();if(initial)fit();
    await historyMenu()
  }catch(e){status(e.message);$('#retry').hidden=false}finally{loading=false;controls()}
}
$('#retry').onclick=()=>load(false,true);
$('#refreshRoster').onclick=()=>load(false,true);
$('#crumbs').onclick=e=>{if(e.target.dataset.enter)enter(e.target.dataset.enter)};
$('#constraints').onclick=()=>{if(!doc)return;selectedEdge=null;selected=current;inspect();fields();board();controls();$('#actions').open=false};
$('#nodes').onclick=e=>{const el=e.target.closest('[data-id]');if(!el)return;if(e.target.closest('.delete-node'))deleteSelected(el.dataset.id);else if(e.target.closest('.drill')){if(get(el.dataset.id)?.type==='boundary')returnParent(el.dataset.id);else enter(el.dataset.id)}else{selectedEdge=null;selected=el.dataset.id;inspect();fields();board();controls()}};
$('#nodes').onkeydown=e=>{if(e.target.dataset.id&&e.key==='Enter'){if(get(e.target.dataset.id)?.type==='boundary')returnParent(e.target.dataset.id);else enter(e.target.dataset.id)}};
$('#fields').onclick=e=>{
  if(e.target.id==='returnParent'){returnParent(selected);return}
  if(e.target.dataset.editEdge){selectEdge(e.target.dataset.editEdge);return}
  if(viewing&&e.target.id!=='down')return;
  if(e.target.id==='removeEdge'){removeEdge(doc,selectedEdge);selectedEdge=null;selected=null;inspector.hidden=true;change();render();return}
  if(e.target.id==='addEdge'){connect(selected,$('#edgeTarget').value);return}
  if(e.target.id==='down')enter(selected);
  if(e.target.id==='trial'){
    const n=get(selected);if(!n?.bot)return;
    if(dirty){status('请先发布流程再试跑');return}
    const prompt=window.prompt('向该员工试跑什么验证指令？');if(!prompt?.trim())return;
    if(!confirm('将使用本机无工具模型验证「'+n.name+'」的已发布 SOP。继续？'))return;
    const id=crypto.randomUUID();
    fetch('/api/dispatch',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,bot:n.bot,kind:'trial',text:prompt.trim(),version:base,confirmation:'local-no-tools'})})
      .then(async r=>{const v=await r.json();if(!r.ok)throw Error(v.error);status('试跑已提交 · 回执 '+id);})
      .catch(error=>status(error.message));return;
  }
  if(e.target.id==='removeNode')deleteSelected(selected);
};
function deleteSelected(id){
  if(viewing||!doc||!id)return;
  const parent=get(id)?.parent;
  if(!removeNode(doc,id))return;
  if(!get(current))current=parent||'root';
  selected=null;selectedEdge=null;inspector.hidden=true;change();render();
  status('节点及关联连线已从草稿删除');
}
document.addEventListener('keydown',e=>{
  if(!['Delete','Backspace'].includes(e.key)||e.isComposing||e.defaultPrevented||viewing||
     e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])'))return;
  if(selected&&selected!==current&&!selectedEdge){e.preventDefault();deleteSelected(selected)}
});
$('#fields').oninput=e=>{
  if(viewing)return;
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
  const el=e.target.closest('.node');if(e.button!==0||drag||!el||e.target.closest('.drill,.delete-node'))return;
  const n=get(el.dataset.id);selectedEdge=null;selected=n.id;inspect();fields();controls();if(viewing||n.type==='boundary'&&!e.target.closest('[data-port]'))return;
  drag={pointer:e.pointerId,id:n.id,wire:e.target.closest('[data-port]')?.dataset.port,sx:e.clientX,sy:e.clientY,x:n.x,y:n.y};
  vp.classList.toggle('wiring',!!drag.wire);$('#nodes').setPointerCapture(e.pointerId);
};
$('#nodes').onpointermove=e=>{if(drag?.pointer!==e.pointerId)return;if(drag.wire){const a=anchorPoint(get(drag.id),drag.wire),b=camera.world(e.clientX,e.clientY);$('#preview path').setAttribute('d',`M ${a.x} ${a.y} L ${b.x} ${b.y}`);return}const n=get(drag.id);n.x=Math.round(drag.x+(e.clientX-drag.sx)/camera.scale);n.y=Math.round(drag.y+(e.clientY-drag.sy)/camera.scale);scheduleBoard()};
$('#nodes').onpointerup=e=>{
  if(drag?.pointer!==e.pointerId)return;const d=drag;drag=null;$('#preview path').removeAttribute('d');const n=get(d.id);
  if(d.wire){const port=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-port]');vp.classList.remove('wiring');const to=port?.closest('.node')?.dataset.id;if(to&&to!==n.id){connect(n.id,to,{fromAnchor:d.wire,toAnchor:port.dataset.port});return}}
  else if(n.x!==d.x||n.y!==d.y)change();board();fields();controls();
};
$('#nodes').onpointercancel=e=>{
  if(drag?.pointer!==e.pointerId)return;
  const n=get(drag.id);n.x=drag.x;n.y=drag.y;drag=null;vp.classList.remove('wiring');$('#preview path').removeAttribute('d');board();
};
$('#reload').onclick=()=>{if((!dirty&&!savedView?.dirty)||confirm('放弃当前草稿并载入生效版本？')){viewing='';savedView=null;$('#history').value='';$('#sop').href='/api/sop';localStorage.removeItem(draftKey);load(true,true)}};
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>4*1024*1024)throw Error('文件过大');const value=importDoc(JSON.parse(await file.text()));doc=value;selectedEdge=null;current=selected='root';inspector.hidden=true;change();render();fit();status('已导入草稿，可复核后发布')}catch(err){status(err.message)}e.target.value=''};
$('#export').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));a.href=url;a.download='流程方案.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('#publish').onclick=async()=>{
  try{const r=await fetch('/api/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({doc,base})});const v=await r.json();if(!r.ok)throw Error(v.error);dirty=false;localStorage.removeItem(draftKey);await load(true);status('已更新到 DSH · 生效版本 '+v.version)}catch(e){status(e.message)}
};
window.addEventListener('hashchange',()=>{if(doc)enter(get('dept-'+location.hash.slice(1))?'dept-'+location.hash.slice(1):'root')});
ai=mountAI({getState:()=>({doc,current,selected,selectedEdge,readOnly:!!viewing}),
  commit:next=>{doc=normalize(next);change();render()}});
controls();load();setInterval(()=>{if(!document.hidden)load()},8000);
