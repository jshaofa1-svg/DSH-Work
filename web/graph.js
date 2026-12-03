// The same normalization runs on import, publication, and host prompt assembly.
export const types = {actor: '主体', event: '事件', decision: '判定'};
const identifier = /^[a-zA-Z0-9_-]{1,96}$/;
const validId = id => typeof id === 'string' && identifier.test(id);
export function createEdge(from, to, options = {}) {
  return {id: 'edge-' + crypto.randomUUID(), from, to, kind: 'transition',
    label: '交接', condition: '', artifact: '', ...options};
}
export function normalize(doc) {
  if (doc?.schema !== 1 || !Array.isArray(doc.nodes) || !doc.nodes.length || doc.nodes.length > 20000)
    throw Error('流程格式无效');
  if (doc.graphVersion !== undefined && doc.graphVersion !== 2) throw Error('不支持的流程版本');
  const ids = new Map();
  for (const n of doc.nodes) {
    if (!n || !validId(n.id) || ids.has(n.id) || typeof n.name !== 'string' || !n.name.trim()) throw Error('节点名称或 ID 无效');
    n.type ??= n.id.startsWith('step-') ? 'event' : 'actor';
    if (!Object.hasOwn(types,n.type) || ['name','bot','input','output','gate'].some(k=>typeof n[k]!=='string'||n[k].length>8000)
        || ![n.x,n.y].every(Number.isFinite) || !Array.isArray(n.deps) || new Set(n.deps).size!==n.deps.length) throw Error('节点字段无效');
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
  if (doc.edges===undefined && doc.graphVersion===undefined) doc.edges=[];
  if (!Array.isArray(doc.edges) || doc.edges.length>80000) throw Error('连线字段无效');
  const edgeIds = new Set(), hard = new Set(), outputs = new Map();
  for(const e of doc.edges) {
    if(!e || !validId(e.id) || edgeIds.has(e.id) || !['dependency','transition'].includes(e.kind)
        || ['label','condition','artifact'].some(k=>typeof e[k]!=='string'||e[k].length>8000)) throw Error('连线字段无效');
    edgeIds.add(e.id);
    if(!ids.has(e.from)||!ids.has(e.to)||e.from===e.to||ids.get(e.from).parent!==ids.get(e.to).parent) throw Error('连线必须位于同一画布');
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
