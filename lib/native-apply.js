import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,mergeManaged,splitManaged,begin,end} from './profiles-plan.js';

const keys=new Set(['bot','block','oldBlock','role','oldRole','attachment','removes']);
const text=(value,max)=>typeof value==='string'&&value.length<=max;

// Invoked only inside the ds-bot host. Its own save queue owns state.lock and
// performs the atomic replacement of state.json.
export async function applyNativePlans(runtime,plans){
  if(!runtime?.state||typeof runtime.save!=='function'||runtime.readOnly?.()!==undefined)
    throw Error('DSH 宿主名册当前不可写');
  if(!Array.isArray(plans)||plans.length>100)throw Error('岗位修改数量无效');
  const updates=[];
  for(const plan of plans){
    if(!plan||Object.keys(plan).some(key=>!keys.has(key))||!text(plan.bot,100)||
       (plan.block!==undefined&&!text(plan.block,240000))||
       (plan.oldBlock!==undefined&&!text(plan.oldBlock,240000))||
       (plan.role!==undefined&&!text(plan.role,24)))throw Error('岗位修改字段无效');
    const bot=runtime.state.bots?.[plan.bot];
    if(!bot||bot.id!==plan.bot)throw Error('岗位已从宿主名册移除');
    const next={};
    if(plan.block!==undefined){
      if(plan.block&&!plan.block.startsWith(begin))throw Error('受控区块格式无效');
      if(plan.block&&!plan.block.endsWith(end))throw Error('受控区块格式无效');
      const parts=splitManaged(bot.instructions||'');
      if(parts.managed!==(plan.oldBlock||''))throw Error('手写提示词或受控区块已变化');
      next.instructions=mergeManaged(parts,plan.block);
    }
    if(plan.role!==undefined){
      if((bot.role||'')!==(plan.oldRole||''))throw Error('原生角色已变化');
      next.role=plan.role;
    }
    if(plan.attachment){
      const {names,expect}=plan.attachment;
      if(!Array.isArray(names)||names.length>256||!text(expect,64)||
         !names.every(name=>text(name,160)&&Object.hasOwn(runtime.state.capabilities?.items||{},name))||
         digest(bot.capabilities||[])!==expect)throw Error('原生能力目录或绑定已变化');
      next.capabilities=[...names];
    }
    updates.push({bot,next});
  }
  if(!updates.some(({next})=>Object.keys(next).length))return {updated:0};
  const originalBytes=fs.readFileSync(runtime.statePath);
  JSON.parse(originalBytes.toString('utf8'));
  const backup=runtime.statePath+'.bak-dsh-work-'+Date.now()+'-'+randomUUID().slice(0,8);
  fs.writeFileSync(backup,originalBytes,{mode:0o600,flag:'wx'});
  const prior=updates.map(({bot,next})=>Object.fromEntries(Object.keys(next).map(key=>[key,bot[key]])));
  try{
    updates.forEach(({bot,next})=>Object.assign(bot,next));
    await runtime.save({required:true});
    const saved=JSON.parse(fs.readFileSync(runtime.statePath,'utf8'));
    for(let i=0;i<updates.length;i++)for(const [key,value] of Object.entries(updates[i].next))
      if(digest(saved.bots?.[updates[i].bot.id]?.[key])!==digest(value))throw Error('原生名册读回不一致');
  }catch(error){
    updates.forEach(({bot,next},i)=>{for(const key of Object.keys(next))if(digest(bot[key])===digest(next[key]))bot[key]=prior[i][key]});
    throw error;
  }
  return {updated:updates.length,backup:path.basename(backup)};
}
