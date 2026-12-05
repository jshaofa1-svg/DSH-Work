import {mountProfileEditor} from './profiles.js';
import {mountAI} from './ai.js';
import {anchors,anchorPoint,route,arrange} from './routes.js';
import {insideBox,alignNodes} from './selection.js';
import {searchWorkflow} from './search.js';
import {minimapLayout} from './minimap.js';
import {attachCamera,frameNodes} from './camera.js';
import {types,normalize,syncBoundaries,connectBoundaries,createEdge,removeEdge,removeNode,clearLevel} from './graph.js';
const $=s=>document.querySelector(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let ai,selectedEdge=null;
let sections=[],viewing='',savedView=null,versionKey='',lastWarning='';
let doc,base,bots=[],botStatus=new Map(),statusVisible=false,current='root',selected='root',selectedIds=new Set(),dirty=false,loading=false;
let publishing=false;
const get=id=>doc.nodes.find(n=>n.id===id),children=()=>doc.nodes.filter(n=>n.parent===current);
const versionName=(id,label)=>{
  const date=new Date(Number(String(id).split('-')[0]));
  return Number.isNaN(date.getTime())?label:label+' · '+date.toLocaleString('zh-CN');
};
function showVersion(id,label,detail=''){
  $('#version').textContent=versionName(id,label)+detail;
  $('#version').title='内部版本 ID：'+id;
}
let statusTimer=null;
const status=(text,ttl=4000)=>{
  const el=$('#status'),fb=$('#feedback');
  if(!el)return;
  el.textContent=text;
  fb.classList.remove('fade-out');
  if(statusTimer){clearTimeout(statusTimer);statusTimer=null}
  if(ttl>0)statusTimer=setTimeout(()=>{fb.classList.add('fade-out');statusTimer=null},ttl);
};
window.__dshStatus=status;
const vp=$('#viewport'), library=$('#library'), inspector=$('#inspector');
const toolbar=$('#toolbar');
const positionPanels=()=>$('#workspace').style.setProperty('--panel-top',Math.ceil(toolbar.getBoundingClientRect().bottom+12)+'px');
new ResizeObserver(positionPanels).observe(toolbar);positionPanels();
const camera=attachCamera(vp,$('#board'),$('#zoom'),()=>clearSelection(),()=>scheduleMiniMap());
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
  inspector.hidden=true;selectedEdge=null;selected=null;selectedIds.clear();
  if(doc){board();controls()}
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
function fit(actual=false,ids=null){if(doc){const ns=ids?children().filter(n=>ids.has(n.id)):children();camera.set(frameNodes(ns,visibleBox(),actual))}}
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
$('#statusToggle').onclick=()=>{statusVisible=!statusVisible;$('#statusToggle').setAttribute('aria-pressed',String(statusVisible));board()};
$('#marqueeToggle').onclick=()=>{marqueeEnabled=!marqueeEnabled;$('#marqueeToggle').setAttribute('aria-pressed',String(marqueeEnabled));if(!marqueeEnabled)$('#selectionBox').hidden=true;status(marqueeEnabled?'框选模式：直接拖动画布即可框选节点':'已退出框选模式，按住 Shift 拖拽仍可框选')};
$('#snapToggle').onclick=()=>{snapEnabled=!snapEnabled;$('#snapToggle').setAttribute('aria-pressed',String(snapEnabled));status(snapEnabled?'节点对齐磁吸已开启（拖动时吸附网格与相邻节点）':'节点对齐磁吸已关闭')};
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
  showVersion(base,'生效方案',dirty?' · 有未发布编辑':'');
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
$('#arrange').onclick=()=>{if(doc&&!viewing){arrange(children().filter(n=>n.type!=='boundary'),doc.edges,children().filter(n=>n.type==='boundary'));for(const edge of doc.edges){delete edge.fromAnchor;delete edge.toAnchor}change();board();fit();$('#actions').open=false}};
$('#connectLevels').onclick=()=>{
  if(!doc||viewing)return;
  const next=structuredClone(doc),count=connectBoundaries(next);
  if(!count){status('跨层首尾已连接');return}
  if(!confirm('将自动补齐 '+count+' 条上级入口与返回出口连线，作为未发布草稿，可撤销。继续？'))return;
  doc=next;change();render();status('已补齐 '+count+' 条跨层连线，发布后生效');$('#actions').open=false;
};
$('#lineStyle').onclick=()=>{if(doc&&!viewing){doc.lineStyle=doc.lineStyle==='orthogonal'?'curve':'orthogonal';change();board()}};
function enter(id){if(!doc||!get(id))return;current=id;selectedEdge=null;selected=null;selectedIds.clear();inspector.hidden=true;render();fit()}
function returnParent(id){
  const n=get(id);if(n?.type!=='boundary')return;
  current=n.parent;current=get(current)?.parent||'root';selected=null;selectedIds.clear();selectedEdge=n.boundary.edgeId;
  inspector.hidden=true;render();fit();
}
let pendingBoard=0,dragPending=0;
const ns='http://www.w3.org/2000/svg';
const nodeEls=new Map(),edgeEls=new Map(),handleEls=new Map(),edgeEnds=new Map();
function scheduleBoard(){
  if(!pendingBoard)pendingBoard=requestAnimationFrame(board);
}
function lineLayer(){
  let layer=$('#lines').querySelector('#edge-layer');
  if(!layer){
    $('#lines').innerHTML='<defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="none" stroke="context-stroke"/></marker></defs><g id="edge-layer"></g>';
    layer=$('#lines').querySelector('#edge-layer');
  }
  return layer;
}
function nodeElement(n){
  let el=nodeEls.get(n.id);
  if(el)return el;
  el=document.createElement('article');
  el.tabIndex=0;el.dataset.id=n.id;el.className='node';
  el.innerHTML=`<small class="badge"></small><strong></strong><small class="live-status" hidden></small>${Object.entries(anchors).map(([k,[x,y]])=>`<button class="port" data-port="${k}" aria-label="连接位 ${k.toUpperCase()}" style="left:${100*x}%;top:${100*y}%"></button>`).join('')}<button class="drill"></button><button class="delete-node" title="删除节点" aria-label="删除节点">×</button>`;
  nodeEls.set(n.id,el);
  return el;
}
function paintNode(n){
  const el=nodeElement(n);
  const cls=`node type-${n.type} ${n.type==='boundary'?'boundary-'+n.boundary.direction:''} ${!selectedEdge&&(n.id===selected||selectedIds.has(n.id))?'active':''}`;
  if(el.className!==cls)el.className=cls;
  const left=Number(n.x)+'px',top=Number(n.y)+'px';
  if(el.style.left!==left)el.style.left=left;
  if(el.style.top!==top)el.style.top=top;
  const badge=el.querySelector('.badge');
  const badgeText=n.type==='boundary'?(n.boundary.direction==='in'?'上级入口 IN':'返回出口 OUT'):types[n.type]+(n.bot?' · Bot':'');
  if(badge.textContent!==badgeText)badge.textContent=badgeText;
  const strong=el.querySelector('strong');
  if(strong.textContent!==n.name)strong.textContent=n.name;
  if(strong.title!==n.name)strong.title=n.name;
  const drill=el.querySelector('.drill');
  const drillText=n.type==='boundary'?'返回上级 ↗':'进入子流程 →';
  if(drill.textContent!==drillText)drill.textContent=drillText;
  const live=el.querySelector('.live-status'),s=n.bot&&botStatus.get(n.bot);
  live.hidden=!statusVisible||!s||n.type!=='actor';
  if(!live.hidden){
    const age=Date.now()-(s.activeAt||0),activity=age<86400000?'近期活跃':age<604800000?'本周活跃':'暂无近期活动';
    live.dataset.activity=age<86400000?'recent':age<604800000?'week':'idle';
    live.textContent='● '+activity+' · 在办 '+s.openWorks+(s.needsReview?' · 待人工确认':'');
    live.title=live.textContent;
  }
  el.querySelector('.delete-node').hidden=!(!viewing&&!selectedEdge&&selectedIds.size<2&&selected===n.id&&n.type!=='boundary');
  return el;
}
function paintNodes(items){
  const layer=$('#nodes');
  const live=new Set(items.map(n=>n.id));
  for(const [id,el] of nodeEls)if(!live.has(id)){el.remove();nodeEls.delete(id)}
  let index=0;
  for(const n of items){
    const el=paintNode(n);
    if(layer.children[index]!==el)layer.insertBefore(el,layer.children[index]||null);
    index++;
  }
}
function edgeElement(e){
  let g=edgeEls.get(e.id);
  if(g)return g;
  g=document.createElementNS(ns,'g');
  g.setAttribute('data-edge',e.id);g.setAttribute('data-from',e.from);g.setAttribute('data-to',e.to);
  g.setAttribute('tabindex','0');g.setAttribute('role','button');
  const title=document.createElementNS(ns,'title');
  const hit=document.createElementNS(ns,'path');hit.setAttribute('class','hit');
  const wire=document.createElementNS(ns,'path');wire.setAttribute('class','route');wire.setAttribute('marker-end','url(#arrow)');
  const box=document.createElementNS(ns,'g');
  const rect=document.createElementNS(ns,'rect');rect.setAttribute('y','-11');rect.setAttribute('height','22');rect.setAttribute('rx','10');
  const text=document.createElementNS(ns,'text');text.setAttribute('text-anchor','middle');text.setAttribute('dy','4');
  box.append(rect,text);g.append(title,hit,wire,box);
  lineLayer().append(g);
  edgeEls.set(e.id,g);
  return g;
}
function pathEnds(d){
  const nums=String(d||'').match(/-?\d+(?:\.\d+)?/g)||[];
  if(nums.length<4)return null;
  return {from:{x:+nums[0],y:+nums[1]},to:{x:+nums[nums.length-2],y:+nums[nums.length-1]}};
}
function paintEdge(g,e,d,x,y,w,short){
  const cls=`edge ${e.id===selectedEdge?'picked':''}`;
  if(g.getAttribute('class')!==cls)g.setAttribute('class',cls);
  if(g.getAttribute('data-from')!==e.from)g.setAttribute('data-from',e.from);
  if(g.getAttribute('data-to')!==e.to)g.setAttribute('data-to',e.to);
  const back=/打回|退回|驳回|拒绝|reject|return/i.test(e.label)?'true':'false';
  if(g.getAttribute('data-return')!==back)g.setAttribute('data-return',back);
  const name=e.label||'交接';
  if(g.getAttribute('aria-label')!==name)g.setAttribute('aria-label',name);
  const title=g.querySelector('title');
  const caption=`${e.label} · ${e.condition}`;
  if(title.textContent!==caption)title.textContent=caption;
  for(const path of g.querySelectorAll('path'))if(path.getAttribute('d')!==d)path.setAttribute('d',d);
  const box=g.querySelector('g');
  const transform=`translate(${x} ${y})`;
  if(box.getAttribute('transform')!==transform)box.setAttribute('transform',transform);
  const rect=g.querySelector('rect'),text=g.querySelector('text');
  if(rect.getAttribute('x')!==String(-w/2))rect.setAttribute('x',String(-w/2));
  if(rect.getAttribute('width')!==String(w))rect.setAttribute('width',String(w));
  if(text.textContent!==short)text.textContent=short;
}
function drawEdge(e,positions,context){
  const pair=[e.from,e.to].sort().join(':');
  const index=context.channels.get(pair)||0;
  context.channels.set(pair,index+1);
  if(context.skip&&!context.skip(e))return;
  const a=positions.get(e.from),b=positions.get(e.to);
  if(!a||!b)return;
  const shift=(index%2?1:-1)*Math.ceil(index/2)*45;
  const used=context.fast?[]:context.used;
  const spec=context.fast?{...e,fast:true}:e;
  const {d,pointAt}=route(a,b,spec,doc.lineStyle,used,shift,context.items);
  edgeEnds.set(e.id,pathEnds(d));
  const chars=Array.from(e.label||'交接');
  const short=chars.length>13?chars.slice(0,12).join('')+'…':chars.join('');
  const w=Math.min(170,Math.max(42,chars.length*13+14));
  let x,y;
  if(context.fast)({x,y}=pointAt(.5));
  else{
    for(const t of [.5,.4,.6,.32,.68,.23,.77,.15,.85,.5]){
      ({x,y}=pointAt(t));
      if(context.items.some(n=>x+w/2>n.x-2&&x-w/2<n.x+202&&y+12>n.y&&y-12<n.y+96))continue;
      if(!context.placed.some(p=>Math.abs(p.y-y)<25&&Math.abs(p.x-x)<(p.w+w)/2+4))break;
    }
    context.placed.push({x,y,w});
  }
  paintEdge(edgeElement(e),e,d,x,y,w,short);
}
function drawAllEdges(positions,paths,items){
  const layer=lineLayer();
  const live=new Set(paths.map(e=>e.id));
  for(const [id,g] of edgeEls)if(!live.has(id)){g.remove();edgeEls.delete(id)}
  for(const id of Array.from(edgeEnds.keys()))if(!live.has(id))edgeEnds.delete(id);
  const context={fast:false,used:[],placed:[],channels:new Map(),items};
  let index=0;
  for(const path of paths){
    drawEdge(path,positions,context);
    const g=edgeEls.get(path.id);
    if(layer.children[index]!==g)layer.insertBefore(g,layer.children[index]||null);
    index++;
  }
}
function drawHandles(){
  const svg=$('#handles');
  if(!svg)return;
  const edge=selectedEdge?doc.edges.find(e=>e.id===selectedEdge):null;
  const ends=edge&&edgeEnds.get(edge.id);
  if(!edge||!ends){
    if(handleEls.size){for(const el of handleEls.values())el.remove();handleEls.clear()}
    return;
  }
  for(const [key,point] of [['from',ends.from],['to',ends.to]]){
    let circle=handleEls.get(key);
    if(!circle){
      circle=document.createElementNS(ns,'circle');
      circle.setAttribute('r','7');circle.setAttribute('class','handle');circle.setAttribute('data-handle',key);
      svg.append(circle);handleEls.set(key,circle);
    }
    if(circle.getAttribute('cx')!==String(point.x))circle.setAttribute('cx',String(point.x));
    if(circle.getAttribute('cy')!==String(point.y))circle.setAttribute('cy',String(point.y));
  }
}
function board(){
  cancelAnimationFrame(pendingBoard);pendingBoard=0;
  if(!doc)return;
  const items=children(),positions=new Map(items.map(n=>[n.id,n]));
  $('#board').style.width=Math.max(520,...items.map(n=>n.x+280))+'px';$('#board').style.height=Math.max(350,...items.map(n=>n.y+200))+'px';
  paintNodes(items);
  drawAllEdges(positions,doc.edges.filter(e=>positions.has(e.from)&&positions.has(e.to)),items);
  drawHandles();
  highlightEdges(hoverNode||(!selectedEdge&&selected));
  scheduleMiniMap();
}
function scheduleDragBoard(){
  if(!dragPending)dragPending=requestAnimationFrame(dragBoard);
}
function dragBoard(){
  cancelAnimationFrame(dragPending);dragPending=0;
  if(!doc)return;
  const items=children(),positions=new Map(items.map(n=>[n.id,n]));
  const active=new Set(drag?.ids||[]);
  $('#board').style.width=Math.max(520,...items.map(n=>n.x+280))+'px';$('#board').style.height=Math.max(350,...items.map(n=>n.y+200))+'px';
  paintNodes(items);
  const context={fast:true,used:[],placed:[],channels:new Map(),items,skip:edge=>edge.id===selectedEdge||active.has(edge.from)||active.has(edge.to)};
  for(const e of doc.edges)drawEdge(e,positions,context);
  drawHandles();
  highlightEdges(hoverNode||(!selectedEdge&&selected));
  scheduleMiniMap();
}
let pendingMiniMap=0,miniLayout;
function scheduleMiniMap(){if(!pendingMiniMap)pendingMiniMap=requestAnimationFrame(drawMiniMap)}
function drawMiniMap(){
  pendingMiniMap=0;if(!doc||$('#minimap').hidden)return;
  miniLayout=minimapLayout(children(),camera.state,{width:vp.clientWidth,height:vp.clientHeight});
  const svg=$('#minimap'),fragment=document.createDocumentFragment();
  for(const n of miniLayout.nodes){
    const rect=document.createElementNS(ns,'rect');rect.setAttribute('class','mini-node');rect.dataset.type=n.type;
    for(const key of ['x','y','width','height'])rect.setAttribute(key,String(n[key]));fragment.append(rect);
  }
  const rect=document.createElementNS(ns,'rect');rect.setAttribute('class','mini-view');
  for(const key of ['x','y','width','height'])rect.setAttribute(key,String(miniLayout.viewport[key]));fragment.append(rect);svg.replaceChildren(fragment);
}
$('#minimapToggle').onclick=()=>{
  const svg=$('#minimap');svg.hidden=!svg.hidden;$('#minimapToggle').setAttribute('aria-expanded',String(!svg.hidden));
  $('#minimapToggle').textContent=svg.hidden?'小地图 ▴':'小地图 ▾';if(!svg.hidden)scheduleMiniMap();
};
function navigateMiniMap(e){
  if(!miniLayout)return;
  const rect=$('#minimap').getBoundingClientRect(),world=miniLayout.worldAt((e.clientX-rect.left)*220/rect.width,(e.clientY-rect.top)*140/rect.height),state=camera.state;
  camera.set({...state,x:vp.clientWidth/2-world.x*state.scale,y:vp.clientHeight/2-world.y*state.scale});
}
$('#minimap').onpointerdown=e=>{if(e.button!==0)return;$('#minimap').setPointerCapture(e.pointerId);navigateMiniMap(e)};
$('#minimap').onpointermove=e=>{if(e.buttons&1)navigateMiniMap(e)};
let searchResults=[];
function showSearch(){if(!doc)return;const dialog=$('#searchDialog');if(!dialog.open)dialog.showModal();$('#searchInput').focus();renderSearch()}
function renderSearch(){
  searchResults=searchWorkflow(doc,bots,$('#searchInput').value);
  const panel=$('#searchResults');panel.replaceChildren();
  if(!searchResults.length){const text=document.createElement('p');text.textContent=$('#searchInput').value?'没有匹配结果':'输入关键词搜索所有层级';panel.append(text);return}
  searchResults.forEach((result,i)=>{
    const button=document.createElement('button');button.type='button';button.dataset.result=String(i);
    const title=document.createElement('strong'),path=document.createElement('small');title.textContent=result.title;path.textContent=result.path;
    button.append(title,path);panel.append(button);
  });
}
$('#globalSearch').onclick=showSearch;
$('#searchClose').onclick=()=>$('#searchDialog').close();
$('#searchInput').oninput=renderSearch;
$('#searchResults').onclick=e=>{
  const button=e.target.closest('[data-result]');if(!button)return;
  const result=searchResults[Number(button.dataset.result)],n=get(result?.nodeId);if(!n)return;
  $('#searchDialog').close();current=result.layerId||'root';selected=n.id;selectedIds=n.type==='boundary'?new Set():new Set([n.id]);selectedEdge=null;
  inspect();render();const box=visibleBox(),state=camera.state;
  const scale=Math.max(state.scale,.85);
  vp.classList.add('camera-smooth');camera.set({scale,x:box.x+box.width/2-(n.x+100)*scale,y:box.y+box.height/2-(n.y+48)*scale});
  setTimeout(()=>vp.classList.remove('camera-smooth'),360);status('已定位：'+n.name);
  const el=document.querySelector(`.node[data-id="${CSS.escape(n.id)}"]`);if(el){el.classList.add('pulse');el.addEventListener('animationend',()=>el.classList.remove('pulse'),{once:true})}
};
document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();showSearch()}});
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
  selectedIds.clear();selectedEdge=id;inspect();board();fields();controls();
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
  const boundaryName=id=>{const node=get(id);return node?.type==='boundary'?(node.boundary?.direction==='in'?'上级入口':'返回上级出口'):node?.name||'已移除'};
  const previewLines=[
    ...cross.map(e=>`${boundaryName(e.from)} → [${e.label||'交接'}] → ${boundaryName(e.to)}`),
    ...ports.map(p=>{const edge=doc.edges.find(e=>e.id===p.boundary.edgeId),other=get(edge?.from===n.id?edge?.to:edge?.from);
      const kind=p.boundary.direction==='in'?'子流程入口':'子流程出口';
      return `${kind} · ${other?.name||'上级节点已移除'} · [${edge?.label||'交接'}] · ${doc.edges.filter(e=>e.from===p.id||e.to===p.id).length} 条本层连接`})
  ];
  const preview=previewLines.length?'<div class="cross-preview"><strong>跨层上下游 · '+previewLines.length+' 条</strong>'+
    previewLines.slice(0,2).map(line=>`<p>${esc(line)}</p>`).join('')+
    (previewLines.length>2?`<details><summary>查看其余 ${previewLines.length-2} 条链路</summary>${previewLines.slice(2).map(line=>`<p>${esc(line)}</p>`).join('')}</details>`:'')+'</div>':'';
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
  selectedEdge=null;selected=id;selectedIds=new Set([id]);change();render();
}
$('.components').onclick=e=>{if(e.target.dataset.add)addNode(e.target.dataset.add)};
$('#roster').onclick=e=>{const b=bots.find(b=>b.id===e.target.dataset.bot);if(b)addNode('actor',b)};
$('#roster').ondragstart=e=>{if(e.target.dataset.bot)e.dataTransfer.setData('application/x-dsh-bot',e.target.dataset.bot)};
$('#viewport').ondragover=e=>{if(!viewing&&e.dataTransfer.types.includes('application/x-dsh-bot'))e.preventDefault()};
$('#viewport').ondrop=e=>{e.preventDefault();const bot=bots.find(b=>b.id===e.dataTransfer.getData('application/x-dsh-bot'));if(bot)addNode('actor',bot,camera.world(e.clientX,e.clientY))};
function controls(){
  $('#batchBar').hidden=selectedIds.size<2;
  $('#batchCount').textContent='已选 '+selectedIds.size+' 个节点';
  for(const button of $('#batchBar').querySelectorAll('button'))button.disabled=!!viewing;
  for(const el of document.querySelectorAll('#scopeType,#scopeTargets,#roomIds'))el.disabled=!!viewing||!doc;
  ai?.refresh();
  $('#undo').disabled=!!viewing||!undoStack.length;$('#redo').disabled=!!viewing||!redoStack.length;
  $('#restoreVersion').hidden=!viewing;$('#draftDot').hidden=!dirty||!!viewing;
  $('#lineStyle').textContent=doc?.lineStyle==='orthogonal'?'折线':'弧线';
  for(const el of document.querySelectorAll('[data-add],#publish,#import,#arrange,#connectLevels,#clearAll,#clearEvents,#lineStyle'))el.disabled=!!viewing||(!doc&&el.id!=='import');
  if(publishing)$('#publish').disabled=true;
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
    v.versions.map(id=>`<option value="${esc(id)}">${esc(versionName(id,'历史方案'))}</option>`).join('');$('#history').value=viewing}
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
  if(!id||!confirm('永久删除'+versionName(id,'历史方案')+'？该版本的流程和 SOP 文件将从磁盘移除。'))return;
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
    if(!id){if(savedView){({doc,current,dirty,selected,selectedEdge}=savedView);savedView=null}viewing='';$('#sop').href='/api/sop';render();fit();rosterPanel();await load();status('已返回当前生效流程');showVersion(base,'生效方案',dirty?' · 有未发布编辑':'');return}
    const v=await request('/api/version?id='+encodeURIComponent(id));
    if(!viewing)savedView={doc,current,dirty,selected,selectedEdge};
    viewing=id;doc=normalize(v.doc);current=selected='root';selectedEdge=null;inspector.hidden=true;showVersion(id,'历史方案',' · 只读');$('#sop').href='/api/sop?id='+encodeURIComponent(id);render();fit();rosterPanel();status('正在查看已发布流程')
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
    bots=v.bots;sections=v.sections;botStatus=new Map(bots.filter(b=>b.status).map(b=>[b.id,b.status]));
    $('#statusToggle').hidden=!botStatus.size;if(!botStatus.size)statusVisible=false;
    rosterPanel();
    lastWarning=v.warning||'';$('#retry').hidden=!lastWarning;
    if(lastWarning)status(lastWarning,0);else if(fresh)status('名册已刷新 · '+bots.length+' 位员工',0);
    if(viewing)return;
    if(dirty&&!force){if(v.version!==base)status('生效版本已变化，请导出草稿并重载后合并。',0);return}
    if(doc&&v.version===base&&!force)return;
    const initial=!doc;base=v.version;doc=normalize(v.doc);if(selectedEdge&&!doc.edges.some(e=>e.id===selectedEdge))selectedEdge=null;dirty=false;
    publishedSnapshot=JSON.stringify(doc);undoStack=[];redoStack=[];
    if(initial){
      try{const d=JSON.parse(localStorage.getItem(draftKey)||'null');
        if(d&&d.base===base){doc=importDoc(d.doc);dirty=true}
        if(d&&d.base!==base)status('保留了旧版本草稿，当前显示已发布流程。',0)
      }catch{status('本机草稿无法解析，已载入生效流程。',0)}
      const dept='dept-'+decodeURIComponent(location.hash.slice(1));if(get(dept))current=dept;
    }
    lastSnapshot=JSON.stringify(doc);if(dirty&&lastSnapshot!==publishedSnapshot)undoStack.push(publishedSnapshot);
    if(!get(current))current='root';
    if(!get(selected)&&!selectedEdge){selected=null;inspector.hidden=true}
    showVersion(base,'生效方案',dirty?' · 已恢复草稿':'');render();if(initial)fit();
    await historyMenu()
  }catch(e){status(e.message,0);$('#retry').hidden=false}finally{loading=false;controls()}
}
$('#retry').onclick=()=>load(false,true);
$('#refreshRoster').onclick=()=>load(false,true);
$('#crumbs').onclick=e=>{if(e.target.dataset.enter)enter(e.target.dataset.enter)};
$('#constraints').onclick=()=>{if(!doc)return;selectedEdge=null;selected=current;inspect();fields();board();controls();$('#actions').open=false};
$('#nodes').onclick=e=>{
  const el=e.target.closest('[data-id]');if(!el)return;
  if(e.target.closest('.delete-node')){deleteSelected(el.dataset.id);return}
  if(e.target.closest('.drill')){if(get(el.dataset.id)?.type==='boundary')returnParent(el.dataset.id);else enter(el.dataset.id);return}
  const id=el.dataset.id;
  if(e.shiftKey&&get(id)?.type!=='boundary'){
    if(selectedIds.has(id))selectedIds.delete(id);else selectedIds.add(id);
    selected=[...selectedIds].at(-1)||null;selectedEdge=null;
  }else if(!selectedIds.has(id)||selectedIds.size<2){selectedIds=get(id)?.type==='boundary'?new Set():new Set([id]);selected=id;selectedEdge=null}
  if(selectedIds.size<2&&selected){inspect();fields()}else inspector.hidden=true;
  board();controls();
};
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
  selected=null;selectedIds.clear();selectedEdge=null;inspector.hidden=true;change();render();
  status('节点及关联连线已从草稿删除');
}
function deleteBatch(){
  if(viewing||selectedIds.size<2)return;
  const ids=[...selectedIds].filter(id=>get(id)?.type!=='boundary');
  if(!ids.length)return;
  if(!confirm('删除选中的 '+ids.length+' 个节点及其子流程和关联连线？可撤销，发布后生效。'))return;
  for(const id of ids)removeNode(doc,id);
  clearSelection();change();render();status('已批量删除 '+ids.length+' 个节点');
}
$('#batchBar').onclick=e=>{
  if(e.target.id==='batchDelete'){deleteBatch();return}
  const op=e.target.dataset.align;if(!op||viewing)return;
  if(alignNodes(children(),selectedIds,op)){change();board();fit(false,selectedIds);status('已对齐选中节点，可撤销')}
};
document.addEventListener('keydown',e=>{
  if(!['Delete','Backspace'].includes(e.key)||e.isComposing||e.defaultPrevented||viewing||
     e.target.closest('input,textarea,select,[contenteditable]:not([contenteditable=false])'))return;
  if(selectedIds.size>1){e.preventDefault();deleteBatch()}
  else if(selected&&selected!==current&&!selectedEdge){e.preventDefault();deleteSelected(selected)}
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
let drag,handleDrag;
$('#nodes').onpointerdown=e=>{
  const el=e.target.closest('.node');if(e.button!==0||drag||!el||e.target.closest('.drill,.delete-node'))return;
  if(e.shiftKey&&!e.target.closest('[data-port]'))return;
  const n=get(el.dataset.id),wire=e.target.closest('[data-port]')?.dataset.port;
  if(wire||!selectedIds.has(n.id))selectedIds=n.type==='boundary'?new Set():new Set([n.id]);
  selectedEdge=null;selected=n.id;
  if(selectedIds.size<2){inspect();fields()}else inspector.hidden=true;
  controls();if(viewing||n.type==='boundary'&&!wire)return;
  const ids=wire?[n.id]:selectedIds.size>1?[...selectedIds]:[n.id];
  drag={pointer:e.pointerId,id:n.id,ids,wire,sx:e.clientX,sy:e.clientY,positions:ids.map(id=>({id,x:get(id).x,y:get(id).y}))};
  vp.classList.toggle('wiring',!!drag.wire);$('#nodes').setPointerCapture(e.pointerId);
};
$('#nodes').onpointermove=e=>{if(drag?.pointer!==e.pointerId)return;if(drag.wire){const a=anchorPoint(get(drag.id),drag.wire),b=camera.world(e.clientX,e.clientY);$('#preview path').setAttribute('d',`M ${a.x} ${a.y} L ${b.x} ${b.y}`);return}
  for(const p of drag.positions){const n=get(p.id);let nx=Math.round(p.x+(e.clientX-drag.sx)/camera.scale),ny=Math.round(p.y+(e.clientY-drag.sy)/camera.scale);
    if(snapEnabled){const s=snapPoint(nx,ny,p.id,drag.positions);nx=s.x;ny=s.y}
    n.x=nx;n.y=ny}
  scheduleDragBoard()};
const SNAP=10;
function snapPoint(x,y,movingId,moving){
  // 网格吸附（20px）
  const gx=Math.round(x/20)*20,gy=Math.round(y/20)*20;
  if(Math.abs(gx-x)<=SNAP&&Math.abs(gy-y)<=SNAP){x=gx;y=gy}
  // 与相邻节点（非本组拖动）边缘/中线吸附
  const w=200,h=96;
  for(const other of children()){
    if(other.id===movingId||moving?.some(q=>q.id===other.id))continue;
    const ox=other.x,oy=other.y,oxc=other.x+w/2,oyc=other.y+h/2;
    const yNear=Math.abs(y-oy)<=SNAP, yMid=Math.abs(y+h/2-oyc)<=SNAP, yBot=Math.abs(y+h-oy-h)<=SNAP;
    const xNear=Math.abs(x-ox)<=SNAP, xMid=Math.abs(x+w/2-oxc)<=SNAP, xBot=Math.abs(x+w-ox-w)<=SNAP;
    // 水平吸附（对齐左/中/右边缘）
    if(xNear&&(yNear||yMid||yBot))x=ox;
    else if(xMid&&(yNear||yMid||yBot))x=oxc-w/2;
    else if(xBot&&(yNear||yMid||yBot))x=ox+w-w;
    // 垂直吸附（对齐上/中/下边缘）
    if(yNear&&(xNear||xMid||xBot))y=oy;
    else if(yMid&&(xNear||xMid||xBot))y=oyc-h/2;
    else if(yBot&&(xNear||xMid||xBot))y=oy+h-h;
  }
  return {x,y};
}
$('#nodes').onpointerup=e=>{
  if(drag?.pointer!==e.pointerId)return;const d=drag;drag=null;$('#preview path').removeAttribute('d');const n=get(d.id);
  if(d.wire){const port=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-port]');vp.classList.remove('wiring');const to=port?.closest('.node')?.dataset.id;if(to&&to!==n.id){connect(n.id,to,{fromAnchor:d.wire,toAnchor:port.dataset.port});return}}
  else if(d.positions.some(p=>get(p.id).x!==p.x||get(p.id).y!==p.y))change();board();if(selectedIds.size<2)fields();controls();
};
$('#nodes').onpointercancel=e=>{
  if(drag?.pointer!==e.pointerId)return;
  for(const p of drag.positions){const n=get(p.id);n.x=p.x;n.y=p.y}drag=null;vp.classList.remove('wiring');$('#preview path').removeAttribute('d');board();
};
let marquee=null,pendingMarquee=null,marqueeEnabled=false,snapEnabled=true;
const startMarquee=(e,initial)=>{
  const rect=vp.getBoundingClientRect();
  marquee={pointer:e.pointerId,x:e.clientX-rect.left,y:e.clientY-rect.top,world:camera.world(e.clientX,e.clientY),initial:initial?new Set(initial):new Set(selectedIds)};
  pendingMarquee=null;vp.setPointerCapture(e.pointerId);$('#selectionBox').hidden=false;
};
vp.addEventListener('pointerdown',e=>{
  if(e.button!==0||(!e.shiftKey&&!marqueeEnabled)||!doc)return;
  if(e.target.closest('.node,[data-edge]')){
    // 从节点/连线附近起手拖动也能框选：先延迟接管，移动超阈值才转框选
    pendingMarquee={pointer:e.pointerId,sx:e.clientX,sy:e.clientY,active:false};
    return;
  }
  if(e.target.closest('button,input,select,textarea'))return;
  e.preventDefault();e.stopImmediatePropagation();
  startMarquee(e);
},{capture:true});
vp.addEventListener('pointermove',e=>{
  if(pendingMarquee?.pointer===e.pointerId&&!pendingMarquee.active){
    if(Math.abs(e.clientX-pendingMarquee.sx)+Math.abs(e.clientY-pendingMarquee.sy)>5){
      pendingMarquee.active=true;startMarquee(e);
    }else return;
  }
  if(marquee?.pointer!==e.pointerId)return;
  const rect=vp.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,box=$('#selectionBox');
  box.style.left=Math.min(marquee.x,x)+'px';box.style.top=Math.min(marquee.y,y)+'px';
  box.style.width=Math.abs(x-marquee.x)+'px';box.style.height=Math.abs(y-marquee.y)+'px';
},{capture:true});
function endMarquee(e){
  if(marquee?.pointer!==e.pointerId){
    if(pendingMarquee?.pointer===e.pointerId){pendingMarquee=null}
    return;
  }
  const start=marquee;marquee=null;$('#selectionBox').hidden=true;
  const rect=vp.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
  if(e.type==='pointerup'&&Math.abs(x-start.x)+Math.abs(y-start.y)>5){
    const end=camera.world(e.clientX,e.clientY);
    selectedIds=new Set([...start.initial,...insideBox(children(),{x1:start.world.x,y1:start.world.y,x2:end.x,y2:end.y})]);
    selected=[...selectedIds].at(-1)||null;selectedEdge=null;inspector.hidden=selectedIds.size!==1;
    if(selectedIds.size===1)fields();board();controls();
  }
  e.preventDefault();e.stopImmediatePropagation();
}
vp.addEventListener('pointerup',endMarquee,{capture:true});
vp.addEventListener('pointercancel',endMarquee,{capture:true});
$('#handles').onpointerdown=e=>{
  const circle=e.target.closest('.handle');if(e.button!==0||!circle||!selectedEdge)return;
  const edge=doc.edges.find(x=>x.id===selectedEdge);if(!edge)return;
  e.preventDefault();e.stopPropagation();
  handleDrag={pointer:e.pointerId,handle:circle.dataset.handle,edge};
  vp.classList.add('wiring');$('#handles').classList.add('dragging');
  try{$('#handles').setPointerCapture(e.pointerId)}catch{}
};
$('#handles').onpointermove=e=>{
  if(handleDrag?.pointer!==e.pointerId)return;
  const ends=edgeEnds.get(handleDrag.edge.id);if(!ends)return;
  const anchor=handleDrag.handle==='from'?ends.from:ends.to;
  const b=camera.world(e.clientX,e.clientY);
  $('#preview path').setAttribute('d',`M ${anchor.x} ${anchor.y} L ${b.x} ${b.y}`);
};
$('#handles').onpointerup=e=>{
  if(handleDrag?.pointer!==e.pointerId)return;
  const d=handleDrag;handleDrag=null;
  $('#preview path').removeAttribute('d');
  // 命中测试必须在撤掉 wiring/dragging 之前：端口的 pointer-events 由 .wiring .port 提供，
  // 先移除类会让 elementFromPoint 打回节点本体，导致改接永远失效。
  const port=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-port]');
  vp.classList.remove('wiring');$('#handles').classList.remove('dragging');
  const host=port?.closest('.node')?.dataset.id,key=port?.dataset.port;
  if(host&&key&&anchors[key]){
    if(d.handle==='from'){
      if(d.edge.to===host&&key===d.edge.toAnchor){board();return}
      d.edge.from=host;d.edge.fromAnchor=key;
    }else{
      if(d.edge.from===host&&key===d.edge.fromAnchor){board();return}
      d.edge.to=host;d.edge.toAnchor=key;
    }
    change();board();fields();controls();status('已改接连线端点');
  }else board();
};
$('#handles').onpointercancel=e=>{
  if(handleDrag?.pointer!==e.pointerId)return;
  handleDrag=null;$('#preview path').removeAttribute('d');
  vp.classList.remove('wiring');$('#handles').classList.remove('dragging');board();
};
$('#reload').onclick=()=>{if((!dirty&&!savedView?.dirty)||confirm('放弃当前草稿并载入生效版本？')){viewing='';savedView=null;$('#history').value='';$('#sop').href='/api/sop';localStorage.removeItem(draftKey);load(true,true)}};
$('#import').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{try{const file=e.target.files[0];if(!file||file.size>4*1024*1024)throw Error('文件过大');const value=importDoc(JSON.parse(await file.text()));doc=value;selectedEdge=null;current=selected='root';inspector.hidden=true;change();render();fit();status('已导入草稿，可复核后发布')}catch(err){status(err.message)}e.target.value=''};
$('#export').onclick=()=>{const a=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}));a.href=url;a.download='流程方案.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};
$('#publish').onclick=async()=>{
  if(publishing||viewing||!doc)return;
  if(!dirty){status('当前没有未发布更改');return}
  const scope=$('#scopeSummary').textContent.replace(/^当前方案应用：/,'')||'全公司';
  if(!confirm(`即将把当前草稿发布到 DSH 并立即生效。\n应用范围：${scope}\n方案包含 ${doc.nodes.length} 个节点、${doc.edges.length} 条连线。\n确认发布？`))return;
  publishing=true;controls();
  try{const r=await fetch('/api/publish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({doc,base})});const v=await r.json();if(!r.ok)throw Error(v.error);dirty=false;localStorage.removeItem(draftKey);await load(true);status('已更新到 DSH · '+versionName(v.version,'生效方案'))}catch(e){status(e.message)}finally{publishing=false;controls()}
};
window.addEventListener('hashchange',()=>{if(doc)enter(get('dept-'+location.hash.slice(1))?'dept-'+location.hash.slice(1):'root')});
ai=mountAI({getState:()=>({doc,current,selected,selectedEdge,readOnly:!!viewing}),
  commit:next=>{doc=normalize(next);change();render()}});
controls();load();setInterval(()=>{if(!document.hidden)load()},8000);
