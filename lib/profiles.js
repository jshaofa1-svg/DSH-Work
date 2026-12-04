import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {kindOf,planProfiles} from './profiles-plan.js';
import {journalFile,clearPending,readBot,recoveryState} from './profiles-transaction.js';

export function readProfile(source,node) {
  const kind=kindOf(node);
  if(!kind) throw Error('节点没有原生岗位属性');
  return kind==='staff'?{kind,...readBot(source,node.bot)}:{kind};
}
export function hasPendingProfiles(dir) {return fs.existsSync(journalFile(dir));}

// Store holds publish.lock while writing the staged revision and through this
// call. The native rename is the commit point. Failed head activation is retried
// using hashes of exactly the edited fields, even after unrelated native saves.
export function commitProfiles({source,dir,doc,previous,version,base},activate) {
  if(hasPendingProfiles(dir)) throw Error('待恢复的发布尚未完成');
  const plans=planProfiles(doc,previous);
  if(plans.length) {
    const child=spawnSync(process.execPath,[fileURLToPath(new URL('./profiles-transaction.js',import.meta.url))],{
      input:JSON.stringify({source,dir,plans,version,base}),encoding:'utf8',timeout:45000,maxBuffer:64000});
    if(child.error || child.status!==0 || child.stdout!=='ok') throw Error(child.stderr?.trim()||'名册写回未完成');
  }
  activate(version,base);
  if(hasPendingProfiles(dir)) clearPending(dir);
  return version;
}
export function recoverProfiles({source,dir},activate,discard) {
  if(!hasPendingProfiles(dir)) return;
  const {version,base,witness}=JSON.parse(fs.readFileSync(journalFile(dir),'utf8'));
  const valid=id=>typeof id==='string' && /^[0-9]+-[0-9a-f]{8}$/.test(id);
  if(!valid(version) || (base!==null && !valid(base))) throw Error('发布恢复记录无效');
  if(recoveryState(source,witness)==='after') activate(version,base);
  else discard(version);
  clearPending(dir);
}
