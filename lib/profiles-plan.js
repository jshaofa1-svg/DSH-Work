import {createHash} from 'node:crypto';
import {capabilityName} from './profiles-json.js';

export const begin = '<!-- dsh-work:begin -->', end = '<!-- dsh-work:end -->';
export const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const staffId = bot => 'staff-'+createHash('sha256').update(bot).digest('hex').slice(0,24);
export function kindOf(node) {
  if (node?.id?.startsWith('dept-sec-') && node.parent === 'root') return 'department';
  if (typeof node?.bot === 'string' && node.bot && node.id===staffId(node.bot)) return 'staff';
  return null;
}
export function splitManaged(text) {
  const opening=begin, closing=end;
  const start=text.indexOf(opening), finish=text.indexOf(closing,Math.max(0,start));
  if (start<0) {
    if (text.includes(closing)) throw Error('原生提示词的流程标记不完整');
    return {prefix:text,managed:'',suffix:''};
  }
  if (finish<0 || text.indexOf(opening,start+opening.length)>=0 ||
      (text.indexOf(closing)!==finish || text.indexOf(closing,finish+closing.length)>=0)) throw Error('原生提示词的流程标记不完整');
  return {prefix:text.slice(0,start),managed:text.slice(start,finish+closing.length),suffix:text.slice(finish+closing.length)};
}
export function mergeManaged(parts, managed) {
  return parts.prefix+managed+parts.suffix;
}
const fragments = [begin,end];
export function validateProfile(node) {
  const p=node.profile;
  if (p===undefined) return;
  const kind=kindOf(node);
  if (!kind || !p || typeof p!=='object' || Array.isArray(p)) throw Error('节点简介格式无效');
  const permitted=kind==='staff'?['description','prompt','role','attachment','expect']:['description','prompt'];
  for(const key of Object.keys(p)) if(!permitted.includes(key)) throw Error('节点简介字段无效');
  for(const [key,max] of [['description',8000],['prompt',16000],['role',20]]) {
    if(p[key]!==undefined && (typeof p[key]!=='string'||p[key].length>max||fragments.some(s=>p[key].includes(s)))) throw Error('简介或提示词格式无效');
  }
  if(p.expect!==undefined && !/^[a-f0-9]{64}$/.test(p.expect)) throw Error('属性版本无效');
  if (p.attachment!==undefined) {
    if(!p.attachment || !Array.isArray(p.attachment.names) || p.attachment.names.length>256 ||
        !p.attachment.names.every(capabilityName) || new Set(p.attachment.names).size!==p.attachment.names.length ||
        !/^[a-f0-9]{64}$/.test(p.attachment.expect) ||
        Object.keys(p.attachment).some(k=>!['names','expect'].includes(k))) throw Error('能力绑定格式无效');
  }
}
function desired(doc) {
  const result=new Map();
  if (!doc) return result;
  for (const n of doc.nodes) validateProfile(n);
  if (!doc.nodes.some(n=>n.profile)) return result;
  const byId=new Map(doc.nodes.map(n=>[n.id,n]));
  const edges=new Map();
  for(const edge of doc.edges||[]) for(const id of [edge.from,edge.to]) {
    if(!edges.has(id)) edges.set(id,[]);
    edges.get(id).push(edge);
  }
  const children=new Map();
  for(const n of doc.nodes) {
    if(!children.has(n.parent)) children.set(n.parent,[]);
    children.get(n.parent).push(n);
  }
  for(const staff of doc.nodes) {
    if(kindOf(staff)!=='staff') continue;
    const department=byId.get(staff.parent);
    if(!staff.profile && !department?.profile) continue;
    const profile=staff.profile||{}, team=department?.profile||{};
    const lines=[begin];
    for(const [title,value] of [['部门简介',team.description],['部门提示词',team.prompt],['流程角色',profile.role],['岗位简介',profile.description],['岗位提示词',profile.prompt]]) if(value) lines.push(title+'：'+value);
    const relevant=new Set([byId.get('root'),department,staff].filter(Boolean));
    const descendants=[staff];
    for(let i=0;i<descendants.length;i++) for(const child of children.get(descendants[i].id)||[]) {descendants.push(child);relevant.add(child);}
    const includedEdges=new Set();
    for(const n of relevant) {
      lines.push('【'+n.name+'】');
      for(const [title,value] of [['输入',n.input],['输出',n.output],['门禁',n.gate]]) if(value) lines.push(title+'：'+value);
      for(const e of edges.get(n.id)||[]) includedEdges.add(e);
    }
    for(const e of includedEdges) lines.push('交接：'+byId.get(e.from).name+' → '+byId.get(e.to).name+' · '+[e.label,e.condition,e.artifact].filter(Boolean).join(' · '));
    const boundaries=[...relevant].filter(n=>n.type==='boundary');
    if(boundaries.length)lines.push('【上下层级流转】');
    for(const boundary of boundaries){
      const parentEdge=(doc.edges||[]).find(e=>e.id===boundary.boundary.edgeId);
      const peer=byId.get(boundary.boundary.peerId);
      const local=(doc.edges||[]).filter(e=>boundary.boundary.direction==='in'?e.from===boundary.id:e.to===boundary.id);
      lines.push((boundary.boundary.direction==='in'?'上游跨层接入：':'交回上级：')+(peer?.name||'上级')+' ['+(parentEdge?.label||'交接')+'] · '+
        (local.length?local.map(e=>byId.get(boundary.boundary.direction==='in'?e.to:e.from)?.name+' ['+(e.label||'交接')+']').join('、'):'待连接'));
    }
    if(lines.slice(1).some(l=>l.includes(begin)||l.includes(end))) throw Error('流程内容包含保留标记');
    lines.push(end);
    const block=lines.join('\n');
    if(block.length>240000) throw Error('岗位流程提示词过长');
    result.set(staff.bot,{block,attachment:profile.attachment,expect:profile.expect});
  }
  return result;
}
export function planProfiles(doc,previous) {
  const prior=desired(previous), next=desired(doc), plans=[];
  for(const bot of new Set([...prior.keys(),...next.keys()])) {
    const old=prior.get(bot)||{}, current=next.get(bot)||{};
    const plan={bot, removes:!next.has(bot)};
    if(old.block!==current.block) {plan.oldBlock=old.block||'';plan.block=current.block||'';}
    if(current.attachment && digest(old.attachment??null)!==digest(current.attachment)) plan.attachment=current.attachment;
    if(plan.block!==undefined || plan.attachment) plans.push(plan);
  }
  return plans;
}
