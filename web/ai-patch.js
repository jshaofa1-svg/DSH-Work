import {normalize} from './graph.js';
// Stable references in a request reveal neither roster IDs nor Bot assignments.
export const nodeText = ['name', 'input', 'output', 'gate'];
export const edgeText = ['label', 'condition', 'artifact'];
export const fieldLabels = {name:'节点名称',input:'输入物',output:'输出物',gate:'验收门禁',role:'员工角色',description:'简介',prompt:'提示词',label:'事件名称',condition:'触发条件',artifact:'交付物',chat:'聊天内容',x:'横坐标',y:'纵坐标'};
const clip = (value, size) => String(value ?? '').slice(0, size);
const pick = (record, keys) => Object.fromEntries(keys.map(key => [key, clip(record[key], 400)]));
const keysOnly = (obj, allowed) => obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every(k => allowed.includes(k));
const validText = value => typeof value === 'string' && value.length <= 8000;
const coordinate = value => Number.isInteger(value) && Math.abs(value) <= 100000;
const invalid = () => { throw Error('建议包含无法应用到当前画布的操作，请重新生成'); };

export function assertShareable(doc,ids) {
  const index = new Map(doc.nodes.map(n=>[n.id,n]));
  const checked = new Set();
  if (doc.localOnly === true) throw Error('此内容已标记为仅限本机');
  for (const id of ids) {
    for(let n=index.get(id);n&&!checked.has(n.id);n=index.get(n.parent)){
      if(n.localOnly === true) throw Error('此内容已标记为仅限本机');
      checked.add(n.id);
    }
  }
}

export function layerView({doc,current,selected,selectedEdge}) {
  const parent = doc.nodes.find(n => n.id === current);
  if (!parent) throw Error('当前画布不存在');
  const nodes = doc.nodes.filter(n => n.parent === current && n.type !== 'boundary');
  const local = new Map(nodes.map((n,i) => [n.id,'n'+(i+1)]));
  const edges = doc.edges.filter(e => local.has(e.from) && local.has(e.to));
  assertShareable(doc,[current,...local.keys()]);
  if(edges.some(e=>e.localOnly === true))throw Error('此内容已标记为仅限本机');
  const ref = local.get(selected);
  const context = {
    layer:{name:clip(parent.name,120),gate:clip(parent.gate,400)},
    nodes:nodes.map(n => ({ref:local.get(n.id),...pick(n,['name']),type:n.type,x:n.x,y:n.y,
      ...(n.id === selected ? pick(n,['input','output','gate']) : {})})),
    edges:edges.map((e,i) => ({ref:'e'+(i+1),from:local.get(e.from),to:local.get(e.to),...pick(e,['label']),
      ...(e.id === selectedEdge ? pick(e,['condition','artifact']) : {})})),
    selected:selectedEdge ? edges.map(e=>e.id).indexOf(selectedEdge) : -1,
  };
  context.selected = context.selected >= 0 ? 'e'+(context.selected+1) : ref || '';
  // Guard all writable layer fields locally, including unsubmitted values and IDs.
  const signature = JSON.stringify([current, parent.gate, nodes.map(n=>[n.id,n.type,...nodeText.map(k=>n[k]),n.x,n.y]),edges.map(e=>[e.id,e.from,e.to,e.kind,...edgeText.map(k=>e[k])])]);
  return {context,signature,nodes,edges,parent};
}

export function previewPatch(state, patch) {
  if (state.readOnly || !Array.isArray(patch) || !patch.length || patch.length > 30) invalid();
  const doc = structuredClone(state.doc);
  const view = layerView({...state,doc});
  const nodes = new Map(view.nodes.map((n,i)=>['n'+(i+1),n]));
  const edges = new Map(view.edges.map((e,i)=>['e'+(i+1),e]));
  const changes = [];
  for (const op of patch) {
    if (!keysOnly(op,['op','path','value']) || typeof op.path !== 'string') invalid();
    const value = op.value;
    if (op.op === 'add' && op.path === '/nodes/-') {
      if (!keysOnly(value,['ref','type',...nodeText,'x','y']) || typeof value.ref !== 'string' || !/^new[1-9]\d{0,2}$/.test(value.ref) || nodes.has(value.ref)
          || !['actor','event','decision'].includes(value.type) || !validText(value.name) || !value.name.trim()
          || nodeText.some(k=>k in value && !validText(value[k])) || ![value.x,value.y].every(coordinate)) invalid();
      const node = {id:'node-'+crypto.randomUUID(),parent:state.current,bot:'',deps:[],type:value.type,x:value.x,y:value.y};
      for(const field of nodeText) node[field] = value[field] || '';
      doc.nodes.push(node); nodes.set(value.ref,node);
      changes.push({what:'新增节点 · '+node.name,after:JSON.stringify(Object.fromEntries(Object.entries(value).filter(([k])=>k!=='ref')),null,2)});
    } else if (op.op === 'add' && op.path === '/edges/-') {
      if (!keysOnly(value,['from','to',...edgeText]) || !nodes.has(value.from) || !nodes.has(value.to) || value.from === value.to ||
          edgeText.some(k=>k in value && !validText(value[k]))) invalid();
      const from = nodes.get(value.from), to = nodes.get(value.to);
      const edge = {id:'edge-'+crypto.randomUUID(),kind:'transition',from:from.id,to:to.id,label:value.label || '交接',condition:value.condition || '',artifact:value.artifact || ''};
      doc.edges.push(edge);
      changes.push({what:'新增连线 · '+from.name+' → '+to.name,after:[edge.label,edge.condition,edge.artifact].filter(Boolean).join('\n')});
    } else if (op.op === 'replace') {
      const match = /^\/(nodes|edges)\/(n\d+|e\d+|new\d+)\/([a-z]+)$/.exec(op.path);
      let target, field, title;
      if (op.path === '/layer/gate') {
        target=view.parent; field='gate'; title='本层';
      } else if (match) {
        const [,kind,ref,key] = match;
        const isNode = kind === 'nodes';
        target = (isNode ? nodes : edges).get(ref); field=key;
        if (!target || !(isNode ? [...nodeText,'x','y'] : edgeText).includes(field)) invalid();
        if (isNode && field==='name' && /^(staff-|dept-)/.test(target.id)) throw Error('同步名册中的名称由名册维护');
        title = isNode ? target.name : target.label || '交接';
      } else invalid();
      if (['x','y'].includes(field) ? !coordinate(value) : !validText(value) || (field==='name' && !value.trim())) invalid();
      changes.push({what:title+' · '+fieldLabels[field],before:String(target[field] ?? ''),after:String(value)});
      target[field]=value;
    } else invalid();
  }
  if(doc.nodes.length>20000 || doc.edges.length>80000) throw Error('画布已超过容量上限');
  return {doc:normalize(doc),changes};
}
