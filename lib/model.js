import {createHash} from 'node:crypto';

import {normalize,syncBoundaries} from '../web/graph.js';
export const validate=normalize;
export function node(id,parent,name,extra={}){
  return {id,parent,name,bot:'',input:'',output:'',gate:'',type:id.startsWith('step-')?'event':'actor',deps:[],x:32,y:32,...extra};
}
export function empty(){
  return {schema:1,nodes:[node('root',null,'总流程',{gate:'操作前核对授权范围。交接时附上产出与验收结果。'})]};
}
export const departmentId=id=>'dept-'+id;
const staffId=id=>'staff-'+createHash('sha256').update(id).digest('hex').slice(0,24);
export function reconcile(input,roster){
  const doc=structuredClone(input), ids=new Map(doc.nodes.map(n=>[n.id,n]));
  doc.edges??=[];
  const ensure=(id,parent,name,options={})=>{
    if(!ids.has(id)){
      const i=doc.nodes.filter(n=>n.parent===parent).length;
      const n=node(id,parent,name,{x:28+240*(i%3),y:24+130*Math.floor(i/3),...options});
      ids.set(id,n);doc.nodes.push(n);
    }
    return ids.get(id);
  };
  const excluded=new Set(doc.excludedRosterNodes||[]);
  for(const s of roster.sections)if(!excluded.has(departmentId(s.id)))ensure(departmentId(s.id),'root',s.name).name=s.name;
  for(const b of roster.bots){
    if(excluded.has(staffId(b.id))||(!b.primary&&(excluded.has(departmentId(b.section))||(!ids.has(departmentId(b.section))&&excluded.has('dept-unassigned')))))continue;
    const dept=b.primary?'root':ids.has(departmentId(b.section))?departmentId(b.section):ensure('dept-unassigned','root','未分组').id;
    const id=staffId(b.id),staff=ensure(id,dept,b.name);
    if(staff.parent!==dept){
      const oldParent=staff.parent;
      const previousLinks=(doc.edges||[]).filter(e=>e.from===id||e.to===id);
      if(previousLinks.length||staff.deps.length||doc.nodes.some(n=>n.deps.includes(id))){
        const ref=ensure('handoff-'+id+'-'+oldParent,oldParent,b.name+' · 跨部门交接',{
          bot:b.id,x:staff.x,y:staff.y,deps:[...staff.deps]});
        for(const e of previousLinks){if(e.from===id)e.from=ref.id;if(e.to===id)e.to=ref.id}
        for(const n of doc.nodes)n.deps=n.deps.map(d=>d===id?ref.id:d);
      }
      staff.parent=dept;staff.deps=[];
      const i=doc.nodes.filter(n=>n.parent===dept&&n.id!==id).length;
      staff.x=28+240*(i%3);staff.y=24+130*Math.floor(i/3);
    }
    staff.name=b.name;staff.bot=b.id;
    const duplicates=doc.nodes.filter(n=>n.id!==id&&n.type==='actor'&&n.bot===b.id&&n.parent===staff.parent&&n.name===b.name&&!n.id.startsWith('handoff-'));
    for(const other of duplicates){
      if(['input','output','gate'].some(key=>staff[key]&&other[key]&&staff[key]!==other[key])||
          (staff.profile&&other.profile&&JSON.stringify(staff.profile)!==JSON.stringify(other.profile)))continue;
      const meaningful=doc.edges.some(e=>e.from===other.id||e.to===other.id)||doc.nodes.some(n=>n.parent===other.id);
      if(meaningful){staff.x=other.x;staff.y=other.y}
      for(const key of ['input','output','gate'])if(!staff[key]&&other[key])staff[key]=other[key];
      if(!staff.profile&&other.profile)staff.profile=other.profile;
      for(const n of doc.nodes){if(n.parent===other.id)n.parent=id;n.deps=[...new Set(n.deps.map(dep=>dep===other.id?id:dep))].filter(dep=>dep!==n.id)}
      for(const e of doc.edges||[]){if(e.from===other.id)e.from=id;if(e.to===other.id)e.to=id}
      doc.edges=doc.edges.filter(e=>e.from!==e.to);
      doc.nodes.splice(doc.nodes.indexOf(other),1);ids.delete(other.id);
    }
    if(!excluded.has('step-'+id))ensure('step-'+id,staff.id,'岗位执行与验收',{bot:b.id,input:'核对任务要求和前置节点产出',output:'交付产物和验证记录',gate:'验证产出后交接；不满足时记录阻塞原因'});
  }
  syncBoundaries(doc);
  const byId=new Map(doc.nodes.map(n=>[n.id,n]));
  doc.edges=doc.edges.filter(e=>{
    const from=byId.get(e.from),to=byId.get(e.to);
    return !((from?.type==='boundary'||to?.type==='boundary')&&from?.parent!==to?.parent);
  });
  return validate(doc);
}
const kindNames={actor:'主体',event:'事件',decision:'判定',boundary:'边界接口'};
export function sop(input,bot){
  const doc=validate(structuredClone(input));
  const ids=new Map(doc.nodes.map(n=>[n.id,n]));
  const chosen=new Set(['root']);
  const addAncestors=n=>{while(n&&!chosen.has(n.id)){chosen.add(n.id);n=ids.get(n.parent)}};
  const staff=bot&&ids.get(staffId(bot));
  for(const n of doc.nodes){
    if(!bot||n.bot===bot||(n.parent==='root'&&n.type!=='actor')||(staff&&n.parent===staff.parent&&!n.bot))addAncestors(n);
    if(staff&&!n.bot){
      let p=n;while(p&&p.id!==staff.id)p=ids.get(p.parent);
      if(p)addAncestors(n);
    }
  }
  for(const n of doc.nodes)if(n.type==='boundary'&&chosen.has(n.parent))chosen.add(n.id);
  const lines=doc.edges.filter(e=>chosen.has(e.from)||chosen.has(e.to));
  const sections=[];
  for(const n of doc.nodes){
    if(!chosen.has(n.id))continue;
    const chain=[];let p=n;while(p){chain.unshift(p.name);p=ids.get(p.parent)}
    sections.push(['## '+chain.join(' › '),kindNames[n.type]+' · '+n.name,'负责人：'+(n.bot||'未指定'),
      '输入：'+(n.input||'未指定'),'输出：'+(n.output||'未指定'),'验收：'+(n.gate||'未指定')].join('\n'));
  }
  if(lines.length){
    const endpoint=id=>{const n=ids.get(id);return kindNames[n.type]+'「'+n.name+'」'};
    sections.push('## 事件、判定与交接\n'+lines.map(e=>'- '+endpoint(e.from)+' → ['+(e.label||'交接')+
      (e.condition?' · 条件：'+e.condition:'')+(e.artifact?' · 交付：'+e.artifact:'')+'] → '+endpoint(e.to)).join('\n'));
  }
  const handoffs=doc.nodes.filter(n=>n.type==='boundary'&&chosen.has(n.id)).map(n=>{
    const parent=ids.get(n.parent),edge=doc.edges.find(e=>e.id===n.boundary.edgeId),peer=ids.get(n.boundary.peerId);
    const local=doc.edges.filter(e=>n.boundary.direction==='in'?e.from===n.id:e.to===n.id);
    const targets=local.map(e=>ids.get(n.boundary.direction==='in'?e.to:e.from)?.name+' ['+(e.label||'交接')+']').join('、')||'待连接';
    return n.boundary.direction==='in'?'- 上游跨层接入：'+(peer?.name||'上级')+' ['+(edge?.label||'交接')+'] → '+parent.name+' → 本层执行：'+targets:
      '- 本层执行与判定：'+targets+' → '+parent.name+' → 交回上级：'+(peer?.name||'上级')+' ['+(edge?.label||'交接')+']';
  });
  if(handoffs.length)sections.push('## 上下层级流转\n'+handoffs.join('\n'));
  return sections.join('\n\n');
}
