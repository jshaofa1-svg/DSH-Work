import {createHash} from 'node:crypto';

const fields=['name','bot','input','output','gate'];
export function node(id,parent,name,extra={}){
  return {id,parent,name,bot:'',input:'',output:'',gate:'',deps:[],x:32,y:32,...extra};
}
export function empty(){
  return {schema:1,nodes:[node('root',null,'总流程',{gate:'操作前核对授权范围。交接时附上产出与验收结果。'})]};
}
export function validate(doc){
  if(doc?.schema!==1||!Array.isArray(doc.nodes)||!doc.nodes.length||doc.nodes.length>20000)throw Error('流程格式无效');
  const ids=new Map();
  for(const n of doc.nodes){
    if(!/^[a-zA-Z0-9_-]{1,96}$/.test(n.id)||ids.has(n.id)||!n.name?.trim())throw Error('节点名称或 ID 无效');
    if(fields.some(k=>typeof n[k]!=='string'||n[k].length>8000)||![n.x,n.y].every(Number.isFinite)||!Array.isArray(n.deps)||new Set(n.deps).size!==n.deps.length)throw Error('节点字段无效');
    ids.set(n.id,n);
  }
  if(ids.get('root')?.parent!==null)throw Error('缺少总流程');
  const degree=new Map(),outputs=new Map();
  for(const n of doc.nodes){
    if(n.id!=='root'&&!ids.has(n.parent))throw Error('父画布不存在');
    const seen=new Set();let path=n;
    while(path){if(seen.has(path.id))throw Error('层级循环');seen.add(path.id);path=ids.get(path.parent)}
    degree.set(n.id,n.deps.length);
    for(const dep of n.deps){
      if(dep===n.id||!ids.has(dep)||ids.get(dep).parent!==n.parent)throw Error('连线必须位于同一画布');
      if(!outputs.has(dep))outputs.set(dep,[]);
      outputs.get(dep).push(n.id);
    }
  }
  const queue=doc.nodes.filter(n=>!degree.get(n.id)).map(n=>n.id);
  for(let i=0;i<queue.length;i++)for(const id of outputs.get(queue[i])||[]){
    degree.set(id,degree.get(id)-1);if(!degree.get(id))queue.push(id);
  }
  if(queue.length!==ids.size)throw Error('前置依赖不能形成环');
  return doc;
}
export const departmentId=id=>'dept-'+id;
const staffId=id=>'staff-'+createHash('sha256').update(id).digest('hex').slice(0,24);
export function reconcile(input,roster){
  const doc=structuredClone(input), ids=new Map(doc.nodes.map(n=>[n.id,n]));
  const ensure=(id,parent,name,options={})=>{
    if(!ids.has(id)){
      const i=doc.nodes.filter(n=>n.parent===parent).length;
      const n=node(id,parent,name,{x:28+240*(i%3),y:24+130*Math.floor(i/3),...options});
      ids.set(id,n);doc.nodes.push(n);
    }
    return ids.get(id);
  };
  for(const s of roster.sections)ensure(departmentId(s.id),'root',s.name).name=s.name;
  for(const b of roster.bots){
    const dept=ids.has(departmentId(b.section))?departmentId(b.section):ensure('dept-unassigned','root','未分组').id;
    const id=staffId(b.id),staff=ensure(id,dept,b.name);
    if(staff.parent!==dept){
      staff.parent=dept;staff.deps=[];
      for(const n of doc.nodes)n.deps=n.deps.filter(d=>d!==id);
      const i=doc.nodes.filter(n=>n.parent===dept&&n.id!==id).length;
      staff.x=28+240*(i%3);staff.y=24+130*Math.floor(i/3);
    }
    staff.name=b.name;staff.bot=b.id;
    ensure('step-'+id,staff.id,'岗位执行与验收',{bot:b.id,input:'核对任务要求和前置节点产出',output:'交付产物和验证记录',gate:'验证产出后交接；不满足时记录阻塞原因'});
  }
  return validate(doc);
}
function describe(n,doc){
  const names=ids=>ids.map(id=>doc.nodes.find(x=>x.id===id)?.name||id).join('、')||'无';
  return [n.name,'负责人：'+(n.bot||'未指定'),'输入：'+(n.input||'未指定'),'输出：'+(n.output||'未指定'),'验收：'+(n.gate||'未指定'),'前置：'+names(n.deps),'交接：'+names(doc.nodes.filter(x=>x.deps.includes(n.id)).map(x=>x.id))].join('\n');
}
export function sop(doc,bot){
  const ids=new Map(doc.nodes.map(n=>[n.id,n])), chosen=new Set(['root']);
  for(const n of doc.nodes){
    if(!bot||n.bot===bot){let a=n;while(a&&!chosen.has(a.id)){chosen.add(a.id);a=ids.get(a.parent)}}
  }
  if(bot){
    // Include department routing and unassigned steps underneath this employee.
    const staff=ids.get(staffId(bot));
    if(staff){
      for(const n of doc.nodes){
        if(n.parent===staff.parent&&!n.bot)chosen.add(n.id);
        let a=n;
        while(a&&a.id!==staff.id)a=ids.get(a.parent);
        if(a&&(!n.bot||n.bot===bot))chosen.add(n.id);
      }
    }
  }
  return doc.nodes.filter(n=>chosen.has(n.id)).map(n=>{
    const chain=[];let a=n;while(a){chain.unshift(a.name);a=ids.get(a.parent)}
    return '## '+chain.join(' › ')+'\n\n'+describe(n,doc);
  }).join('\n\n');
}
