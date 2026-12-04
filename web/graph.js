// The same normalization runs on import, publication, and host prompt assembly.
export const types = {actor: '主体', event: '事件', decision: '判定', boundary: '边界接口'};
const identifier = /^[a-zA-Z0-9_-]{1,96}$/;
const validId = id => typeof id === 'string' && identifier.test(id);
export const boundaryId=(direction,edgeId)=>'boundary-'+direction+'-'+edgeId;
export function syncBoundaries(doc){
  if(!Array.isArray(doc?.nodes)||!Array.isArray(doc?.edges))return doc;
  const regular=doc.nodes.filter(n=>n.type!=='boundary'&&!n.id?.startsWith('boundary-'));
  const actual=new Map(regular.map(n=>[n.id,n]));
  const old=new Map(doc.nodes.filter(n=>n.type==='boundary').map(n=>[n.id,n]));
  const available=new Map(actual),active=[],pending=[...doc.edges];
  let changed=true;
  while(changed){
    changed=false;
    for(let i=pending.length-1;i>=0;i--){
      const e=pending[i],from=available.get(e.from),to=available.get(e.to);
      if(!from||!to)continue;
      pending.splice(i,1);active.push(e);changed=true;
      for(const [direction,parent,peer] of [['out',from,to],['in',to,from]]){
        if(!actual.has(parent.id)||parent.id==='root')continue;
        const id=boundaryId(direction,e.id),name=(direction==='in'?'来自上级：':'返回上级：')+peer.name+' · ['+(e.label||'交接')+']';
        const previous=old.get(id),node={id,parent:parent.id,name:name.slice(0,8000),bot:'',input:'',output:'',gate:'',type:'boundary',deps:[],x:previous?.x??0,y:previous?.y??0,
          boundary:{direction,edgeId:e.id,peerId:peer.id}};
        available.set(id,node);
      }
    }
  }
  const boundaries=[...available.values()].filter(n=>n.type==='boundary');
  const byParent=new Map();
  for(const n of boundaries){if(!byParent.has(n.parent))byParent.set(n.parent,[]);byParent.get(n.parent).push(n)}
  for(const [parent,ports] of byParent){
    const inside=regular.filter(n=>n.parent===parent),left=Math.min(32,...inside.map(n=>n.x)),right=Math.max(32,...inside.map(n=>n.x+200));
    for(const direction of ['in','out'])ports.filter(n=>n.boundary.direction===direction).sort((a,b)=>a.id.localeCompare(b.id))
      .forEach((n,i)=>{n.x=direction==='in'?left-260:right+60;n.y=32+i*132});
  }
  const live=new Set(active);
  const generated=new Map(boundaries.map(n=>[n.id,n])),seen=new Set();
  doc.nodes=doc.nodes.flatMap(n=>{
    const next=generated.get(n.id)||actual.get(n.id);
    if(!next||seen.has(n.id))return [];
    seen.add(n.id);return [next];
  });
  for(const n of boundaries)if(!seen.has(n.id))doc.nodes.push(n);
  doc.edges=doc.edges.filter(e=>live.has(e)||(!String(e.from).startsWith('boundary-')&&!String(e.to).startsWith('boundary-')));
  return doc;
}
export function createEdge(from, to, options = {}) {
  return {id: 'edge-' + crypto.randomUUID(), from, to, kind: 'transition',
    label: '交接', condition: '', artifact: '', ...options};
}
export function connectBoundaries(doc,eligible=()=>true){
  let added=0;
  for(let pass=0;pass<32;pass++){
    syncBoundaries(doc);
    let round=0;
    for(const parent of doc.nodes.filter(n=>n.type!=='boundary'&&n.id!=='root'&&eligible(n))){
      const children=doc.nodes.filter(n=>n.parent===parent.id),inside=children.filter(n=>n.type!=='boundary');
      if(!inside.length)continue;
      const internal=doc.edges.filter(e=>inside.some(n=>n.id===e.from)&&inside.some(n=>n.id===e.to));
      const starts=inside.filter(n=>!internal.some(e=>e.to===n.id)).sort((a,b)=>a.x-b.x||a.y-b.y);
      const ends=inside.filter(n=>!internal.some(e=>e.from===n.id)).sort((a,b)=>b.x-a.x||b.y-a.y);
      const first=starts.length?starts:[...inside].sort((a,b)=>a.x-b.x||a.y-b.y).slice(0,1);
      const last=ends.length?ends:[...inside].sort((a,b)=>b.x-a.x||b.y-a.y).slice(0,1);
      for(const port of children.filter(n=>n.type==='boundary')){
        const targets=port.boundary.direction==='in'?first:last;
        for(const node of targets){
          const from=port.boundary.direction==='in'?port.id:node.id,to=port.boundary.direction==='in'?node.id:port.id;
          if(doc.edges.some(e=>e.from===from&&e.to===to))continue;
          doc.edges.push(createEdge(from,to,{label:port.boundary.direction==='in'?'上级接入':'交回上级'}));added++;round++;
        }
      }
    }
    if(!round){syncBoundaries(doc);return added}
  }
  throw Error('跨层连线超过安全迭代上限');
}
export function normalize(doc) {
  if (doc?.schema !== 1 || !Array.isArray(doc.nodes) || !doc.nodes.length || doc.nodes.length > 20000)
    throw Error('流程格式无效');
  if (doc.graphVersion !== undefined && doc.graphVersion !== 2) throw Error('不支持的流程版本');
  doc.scope ??= {type:'company',targetIds:[]};
  if(!doc.scope||!['company','section','bot','room'].includes(doc.scope.type)||
      !Array.isArray(doc.scope.targetIds)||doc.scope.targetIds.length>100||
      !doc.scope.targetIds.every(id=>validId(id))||new Set(doc.scope.targetIds).size!==doc.scope.targetIds.length||
      (doc.scope.type==='company'?doc.scope.targetIds.length!==0:doc.scope.targetIds.length===0))throw Error('方案应用范围无效');
  if (doc.excludedRosterNodes !== undefined && (!Array.isArray(doc.excludedRosterNodes) ||
      !doc.excludedRosterNodes.every(id => validId(id) && /^(dept-|staff-|step-staff-)/.test(id))))
    throw Error('名册节点设置无效');
  if(doc.lineStyle!==undefined&&!['curve','orthogonal'].includes(doc.lineStyle))throw Error('线型无效');
  if(doc.edges===undefined&&doc.graphVersion===undefined)doc.edges=[];
  syncBoundaries(doc);
  const ids = new Map();
  for (const n of doc.nodes) {
    if (!n || !validId(n.id) || ids.has(n.id) || typeof n.name !== 'string' || !n.name.trim()) throw Error('节点名称或 ID 无效');
    n.type ??= n.id.startsWith('step-') ? 'event' : 'actor';
    if (!Object.hasOwn(types,n.type) || ['name','bot','input','output','gate'].some(k=>typeof n[k]!=='string'||n[k].length>8000)
        || ![n.x,n.y].every(Number.isFinite) || !Array.isArray(n.deps) || new Set(n.deps).size!==n.deps.length) throw Error('节点字段无效');
    if(n.type==='boundary'&&(!n.boundary||!['in','out'].includes(n.boundary.direction)||!validId(n.boundary.edgeId)||!validId(n.boundary.peerId)||n.id!==boundaryId(n.boundary.direction,n.boundary.edgeId)))throw Error('边界接口字段无效');
    ids.set(n.id,n);
  }
  if (ids.get('root')?.parent !== null) throw Error('缺少总流程');
  const rooted = new Set(['root']);
  for (const n of ids.values()) {
    const seen = new Set(); let p=n;
    while (!rooted.has(p.id)) {
      if(seen.has(p.id)) throw Error('层级循环');
      seen.add(p.id); p=ids.get(p.parent);
      if(!p) throw Error('父画布不存在');
    }
    for(const id of seen) rooted.add(id);
  }
  if (!Array.isArray(doc.edges) || doc.edges.length>80000) throw Error('连线字段无效');
  const edgeIds = new Set(), hard = new Set(), outputs = new Map();
  for(const e of doc.edges) {
    if(!e || !validId(e.id) || edgeIds.has(e.id) || !['dependency','transition'].includes(e.kind)
        || ['label','condition','artifact'].some(k=>typeof e[k]!=='string'||e[k].length>8000)) throw Error('连线字段无效');
    if([e.fromAnchor,e.toAnchor].some(a=>a!==undefined&&!['n','ne','e','se','s','sw','w','nw'].includes(a)))throw Error('锚点无效');
    edgeIds.add(e.id);
    if(!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||ids.get(e.from).parent!==ids.get(e.to).parent) throw Error('连线必须位于同一画布');
    if(ids.get(e.from).boundary?.direction==='out'||ids.get(e.to).boundary?.direction==='in')throw Error('边界接口连线方向无效');
    if(e.kind==='dependency') {
      hard.add(e.from+':'+e.to);
      const n=ids.get(e.to);if(!n.deps.includes(e.from)) n.deps.push(e.from);
    }
  }
  let serial=0;
  for(const n of ids.values()) for(const dep of n.deps) {
    if(dep===n.id||!ids.has(dep)||ids.get(dep).parent!==n.parent) throw Error('前置依赖必须位于同一画布');
    if(!hard.has(dep+':'+n.id)) {
      let id;do {id='dependency-'+(++serial)} while(edgeIds.has(id));
      edgeIds.add(id);doc.edges.push({id,from:dep,to:n.id,kind:'dependency',label:'前置完成',condition:'',artifact:''});
    }
    if(!outputs.has(dep)) outputs.set(dep,[]);
    outputs.get(dep).push(n.id);
  }
  const degree=new Map(doc.nodes.map(n=>[n.id,n.deps.length]));
  const queue=doc.nodes.filter(n=>!n.deps.length).map(n=>n.id);
  for(let i=0;i<queue.length;i++) for(const id of outputs.get(queue[i])||[]) {
    degree.set(id,degree.get(id)-1);if(!degree.get(id))queue.push(id);
  }
  if(queue.length!==ids.size)throw Error('前置依赖不能形成环');
  // Older roster writers preserve unknown fields but may regenerate managed rows.
  // Honor explicit removals when reading their revisions as well as on publication.
  const revived = (doc.excludedRosterNodes || []).filter(id => ids.has(id));
  if (revived.length) pruneSubtrees(doc, revived);
  doc.graphVersion=2;
  return doc;
}
export function removeEdge(doc,id) {
  const edge=doc.edges.find(e=>e.id===id);
  if(!edge)return;
  doc.edges=doc.edges.filter(e=>e.id!==id);
  if(edge.kind==='dependency'&&!doc.edges.some(e=>e.kind==='dependency'&&e.from===edge.from&&e.to===edge.to)){
    const n=doc.nodes.find(n=>n.id===edge.to);if(n)n.deps=n.deps.filter(d=>d!==edge.from);
  }
}

// A managed node removed from the workflow stays removed on the next roster sync.
export function removeNode(doc, id) {
  const target = doc.nodes.find(n => n.id === id);
  if (!target || id === 'root'||target.type==='boundary') return false;
  if (/^(dept-|staff-|step-staff-)/.test(id)) {
    doc.excludedRosterNodes = [...new Set([...(doc.excludedRosterNodes || []), id])];
  }
  pruneSubtrees(doc, [id]);
  return true;
}

function pruneSubtrees(doc, roots) {
  const children = new Map();
  for (const n of doc.nodes) {
    if (!children.has(n.parent)) children.set(n.parent, []);
    children.get(n.parent).push(n.id);
  }
  const removed = new Set(roots);
  for (const parent of removed) for (const child of children.get(parent) || []) removed.add(child);
  doc.nodes = doc.nodes.filter(n => !removed.has(n.id));
  for (const n of doc.nodes) n.deps = n.deps.filter(dep => !removed.has(dep));
  doc.edges = doc.edges.filter(e => !removed.has(e.from) && !removed.has(e.to));
}

export function clearLevel(doc,parent,eventsOnly=false) {
  const roots=doc.nodes.filter(n=>n.parent===parent&&n.type!=='boundary'&&(!eventsOnly||n.type==='event')).map(n=>n.id);
  if(!roots.length)return null;
  const before=doc.nodes.length,edges=doc.edges.length;
  const managed=roots.filter(id=>/^(dept-|staff-|step-staff-)/.test(id));
  if(managed.length)doc.excludedRosterNodes=[...new Set([...(doc.excludedRosterNodes||[]),...managed])];
  let promoted=0;
  if(eventsOnly){
    const removed=new Set(roots);
    for(const node of doc.nodes)if(node.type!=='boundary'&&removed.has(node.parent)){node.parent=parent;promoted++}
  }
  pruneSubtrees(doc,roots);
  return {promoted,direct:roots.length,nested:before-doc.nodes.length-roots.length,edges:edges-doc.edges.length};
}
