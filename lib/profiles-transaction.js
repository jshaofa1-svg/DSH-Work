import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import http from 'node:http';
import {inspectBytes,replaceBytes} from './profiles-json.js';
import {digest,mergeManaged,splitManaged} from './profiles-plan.js';

const journalName='native-profile-pending.json';
export const journalFile=dir=>path.join(dir,journalName);
const field=(row,key)=>row?.value.get(key)?.value;
const capList=row=>(field(row,'capabilities')||[]).map(part=>part.value);
const sameStamp=(a,b)=>a.dev===b.dev && a.ino===b.ino && a.size===b.size && a.mtimeNs===b.mtimeNs && a.ctimeNs===b.ctimeNs;
function sourceBytes(source) {
  const fd=fs.openSync(source,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    const stat=fs.fstatSync(fd,{bigint:true});
    if(!stat.isFile()) throw Error('名册文件类型无效');
    const bytes=fs.readFileSync(fd);
    if(!sameStamp(stat,fs.fstatSync(fd,{bigint:true}))) throw Error('CONFLICT');
    return {stat,bytes};
  } finally {fs.closeSync(fd);}
}
function syncDir(dir) {
  const fd=fs.openSync(dir,'r');
  try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
function exclusive(file,bytes) {
  const fd=fs.openSync(file,'wx',0o600);
  try {fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}
export function clearPending(dir) {
  fs.unlinkSync(journalFile(dir));
  syncDir(dir);
}
function inspected(bytes,ids) {
  const result=inspectBytes(bytes,ids);
  if(result.doc.value.get('version')?.value!==1) throw Error('宿主名册版本不支持写回');
  return result;
}
export function readBot(source,id) {
  const {bytes}=sourceBytes(source);
  const {bots,catalog,doc}=inspectBytes(bytes,new Set([id]));
  const row=bots.get(id);
  if(!row || field(row,'id')!==id) throw Error('名册员工已变化');
  const role=field(row,'role')||'', instructions=field(row,'instructions')||'';
  const promptParts=splitManaged(instructions);
  const attached=capList(row);
  return {role,instructions,managedPrompt:promptParts.managed,
    permission:field(row,'permission')||'',computerLevel:row.value.get('computer')?.value.get('level')?.value||'background',computerEnabled:doc.value.get('computer')?.value.get('enabled')?.value===true,attached,capabilityBase:digest(attached),
    catalog:[...catalog].map(([name,kind])=>({name,kind})),nativeVersion:doc.value.get('version')?.value??null};
}
function requestedEdits(state,plans) {
  const edits=[],witness=[];
  for(const plan of plans) {
    const row=state.bots.get(plan.bot);
    if(!row && plan.removes) continue;
    if(!row || field(row,'id')!==plan.bot) throw Error('名册员工已变化');
    const additions=[];
    const set=(key,old,value)=>{
      if(digest(old)===digest(value)) return;
      const span=row.value.get(key), json=JSON.stringify(value);
      if(span) edits.push({start:span.start,end:span.end,json});
      else additions.push(JSON.stringify(key)+':'+json);
      witness.push({bot:plan.bot,key,before:digest(old),after:digest(value)});
    };
    if(plan.block!==undefined) {
      const original=field(row,'instructions')||'',parts=splitManaged(original);
      if(parts.managed!==plan.block) {
        if(parts.managed!==plan.oldBlock) throw Error('CONFLICT');
        set('instructions',original,mergeManaged(parts,plan.block));
      }
    }
    if(plan.attachment) {
      const current=capList(row),wanted=plan.attachment.names;
      if(!wanted.every(name=>state.catalog.has(name))) throw Error('能力目录已变化');
      if(digest(current)!==digest(wanted) && digest(current)!==plan.attachment.expect) throw Error('CONFLICT');
      set('capabilities',current,wanted);
    }
    if(additions.length) edits.push({start:row.end-1,end:row.end-1,json:','+additions.join(',')});
  }
  if(edits.length) {
    const rev=state.doc.value.get('revision');
    if(!rev || rev.value>=Number.MAX_SAFE_INTEGER) throw Error('宿主名册修订号无效');
    edits.push({start:rev.start,end:rev.end,json:String(rev.value+1)});
  }
  return {edits,witness};
}
function witnessMatch(state,witness,side) {
  return witness.every(({bot,key,[side]:hash})=>{
    if(!['instructions','role','capabilities'].includes(key) || !state.bots.has(bot)) return false;
    const row=state.bots.get(bot);
    return digest(key==='capabilities'?capList(row):field(row,key)||'')===hash;
  });
}
export function recoveryState(source,witness) {
  if(!Array.isArray(witness)||!witness.length) throw Error('发布恢复记录无效');
  const state=inspected(sourceBytes(source).bytes,new Set(witness.map(w=>w.bot)));
  if(witnessMatch(state,witness,'after')) return 'after';
  if(witnessMatch(state,witness,'before')) return 'before';
  throw Error('发布恢复期间名册再次变化');
}
function holdHostLock(source,action) {
  const home=path.dirname(source),lock=path.join(home,'state.lock');
  // A separate worker PID makes our lease visible even when the editor runs
  // inside the bot's own Cordis host. An existing host lease is never stolen.
  const owner=path.join(home,'.dsh-work-lease-'+randomUUID());
  exclusive(owner,JSON.stringify({host:os.hostname(),pid:process.pid,token:randomUUID(),since:Date.now()}));
  const owns=()=>{
    try {
      const a=fs.lstatSync(owner),b=fs.lstatSync(lock);
      return a.dev===b.dev && a.ino===b.ino;
    } catch {return false;}
  };
  try {
    try {fs.linkSync(owner,lock);}catch(e){if(e.code==='EEXIST') throw Error('宿主名册正由其他进程写入');throw e;}
    const check=()=>{if(!owns()) throw Error('CONFLICT');};
    return action(check);
  } finally {
    if(owns()) fs.unlinkSync(lock);
    fs.unlinkSync(owner);
  }
}
function writeTransaction({source,dir,version,base,plans}) {
  const ids=new Set(plans.map(p=>p.bot));
  const preliminary=inspected(sourceBytes(source).bytes,ids);
  if(!requestedEdits(preliminary,plans).edits.length) return;
  return holdHostLock(source,checkLock=>{
    const {bytes,stat}=sourceBytes(source);
    const checkSource=()=>{
      checkLock();
      if(!sameStamp(stat,fs.lstatSync(source,{bigint:true}))) throw Error('CONFLICT');
    };
    const {edits,witness}=requestedEdits(inspected(bytes,ids),plans);
    if(!edits.length) return;
    const next=replaceBytes(bytes,edits);
    if(!witnessMatch(inspected(next,ids),witness,'after')) throw Error('名册写回校验失败');
    const tmp=source+'.dsh-work-'+randomUUID()+'.tmp';
    const backupRoot=path.join(dir,'native-backups');
    fs.mkdirSync(backupRoot,{recursive:true,mode:0o700});
    const backup=Date.now()+'-'+version+'.json', note=journalFile(dir), noteTemp=note+'.'+randomUUID()+'.tmp';
    try {
      exclusive(tmp,next);
      exclusive(path.join(backupRoot,backup),bytes);
      syncDir(backupRoot);
      if(fs.existsSync(note)) throw Error('CONFLICT');
      exclusive(noteTemp,JSON.stringify({version,base,backup,witness}));
      fs.renameSync(noteTemp,note);syncDir(dir);
      checkSource();
      fs.renameSync(tmp,source);syncDir(path.dirname(source));
      if(recoveryState(source,witness)!=='after') throw Error('名册写回校验失败');
    } finally {fs.rmSync(tmp,{force:true});fs.rmSync(noteTemp,{force:true});}
  });
}

async function writeViaHost({source,dir,version,base,plans}) {
  const ids=new Set(plans.map(plan=>plan.bot));
  const {witness,edits}=requestedEdits(inspected(sourceBytes(source).bytes,ids),plans);
  if(!edits.length)return;
  const note=journalFile(dir),temp=note+'.'+randomUUID()+'.tmp';
  if(fs.existsSync(note))throw Error('CONFLICT');
  try{
    exclusive(temp,JSON.stringify({version,base,witness}));
    fs.renameSync(temp,note);syncDir(dir);
    const body=JSON.stringify({plans});
    await new Promise((resolve,reject)=>{
      const request=http.request({socketPath:path.join(dir,'dispatch.sock'),path:'/profiles',method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)},timeout:45000},response=>{
        const chunks=[];response.on('data',part=>chunks.push(part));response.on('end',()=>response.statusCode===200?resolve():reject(Error('DSH 原生写回失败')));
      });
      request.on('error',reject);request.on('timeout',()=>request.destroy(Error('DSH 原生写回超时')));
      request.end(body);
    });
    if(recoveryState(source,witness)!=='after')throw Error('原生名册读回不一致');
  }finally{fs.rmSync(temp,{force:true});}
}

if(process.argv[1]===fileURLToPath(import.meta.url)) {
  try {
    const input=JSON.parse(fs.readFileSync(0,'utf8'));
    const temporary=where=>{const relative=path.relative(os.tmpdir(),where);return relative&&!relative.startsWith('..')&&!path.isAbsolute(relative)};
    if(process.env.DSH_WORK_TEST_LEGACY_WRITER==='1'&&temporary(input.source)&&temporary(input.dir))writeTransaction(input);
    else await writeViaHost(input);
    process.stdout.write('ok');
  }catch(e) {process.stderr.write(/^[\u3400-\u9fff A-Z]+$/.test(e.message)?e.message:'名册写回失败');process.exitCode=1;}
}
