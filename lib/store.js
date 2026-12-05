import {validateProfile} from './profiles-plan.js';
import {commitProfiles,recoverProfiles,readProfile,hasPendingProfiles} from './profiles.js';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {empty,validate,reconcile,sop} from './model.js';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
const workflowFile=dir=>path.join(dir,fs.existsSync(path.join(dir,'流程方案.json'))?'流程方案.json':'workflow.json');
const sopFile=dir=>path.join(dir,fs.existsSync(path.join(dir,'岗位SOP.md'))?'岗位SOP.md':'SOP.md');
function atomic(file,data){
  const tmp=file+'.'+randomUUID()+'.tmp';fs.writeFileSync(tmp,data,{mode:0o600,flag:'wx'});fs.renameSync(tmp,file);
}
export function diagnostic(e){
  if(e.code==='ENOENT')return '缺少名册或版本文件';
  if(e.code==='EACCES'||e.code==='EPERM')return '本机文件访问权限不足';
  if(e instanceof SyntaxError)return 'JSON 文件格式损坏';
  if(e.status!==undefined||e.signal)return '名册解析失败或读取超时';
  if(e.message==='CONFLICT')return '另一项发布正在进行，请重试';
  return /^[\u3400-\u9fff A-Z：]+$/.test(e.message)?e.message:'本机文件读取失败';
}
export function settings(config={}){
  const home=process.env.DSH_HOME||path.join(os.homedir(),'.dsh');
  return {dir:config.dir||process.env.DSH_WORK_HOME||path.join(home,'dsh-work'),
    source:config.source||process.env.DSH_WORK_STATE||path.join(home,'bot','state.json'),
    port:Number(config.port??process.env.DSH_WORK_PORT??18767)};
}
export class Store {
  constructor(config={}){Object.assign(this,settings(config));fs.mkdirSync(path.join(this.dir,'versions'),{recursive:true,mode:0o700});}
  head(){const f=path.join(this.dir,'current.json');return fs.existsSync(f)?read(f):null}
  revision(version){if(!/^[0-9]+-[0-9a-f]{8}$/.test(version))throw Error('版本无效');return path.join(this.dir,'versions',version)}
  versions(){
    return fs.readdirSync(path.join(this.dir,'versions')).filter(n=>/^[0-9]+-[0-9a-f]{8}$/.test(n)).sort().reverse();
  }
  loadVersion(version){
    const dir=this.revision(version);
    if(!fs.existsSync(sopFile(dir)))throw Error('版本的 SOP 文件缺失');
    return {version,doc:validate(read(workflowFile(dir)))};
  }
  markdown(version){
    const {doc}=this.loadVersion(version);
    // A legacy writer may have included regenerated, excluded nodes in its Markdown.
    if(doc.excludedRosterNodes?.length)return '# SOP · '+version+'\n\n'+sop(doc)+'\n';
    return fs.readFileSync(sopFile(this.revision(version)),'utf8');
  }
  current(){
    if(hasPendingProfiles(this.dir))this.locked(()=>recoverProfiles({source:this.source,dir:this.dir},(version,base)=>this.activate(version,base,'editor'),version=>fs.rmSync(this.revision(version)+'.tmp',{recursive:true,force:true})));
    const file=path.join(this.dir,'current.json');
    let original;
    try{
      original=fs.readFileSync(file,'utf8');
      return this.loadVersion(JSON.parse(original).version);
    }catch(error){
      const versions=this.versions();
      if(original===undefined&&error.code==='ENOENT'&&!versions.length)return {version:null,doc:empty()};
      for(const version of versions){
        let snapshot;
        try{snapshot=this.loadVersion(version)}catch{continue}
        this.locked(()=>{
          const latest=fs.existsSync(file)?fs.readFileSync(file,'utf8'):undefined;
          if(latest!==original)throw Error('CONFLICT');
          atomic(file,JSON.stringify({version,source:'recovered'}));
        });
        this.recovery='已恢复最近有效版本 '+version+'。原因：'+diagnostic(error);
        return snapshot;
      }
      throw Error('未找到可读的已发布版本：'+diagnostic(error));
    }
  }
  locked(action){
    const file=path.join(this.dir,'publish.lock');
    let fd;
    try{fd=fs.openSync(file,'wx',0o600)}catch(e){if(e.code==='EEXIST')throw Error('CONFLICT');throw e}
    try{return action()}finally{fs.closeSync(fd);fs.unlinkSync(file)}
  }
  history(){
    this.historyCache??=new Map();
    return this.versions().filter(id=>{
      if(!this.historyCache.has(id)){
        try{this.loadVersion(id);this.historyCache.set(id,true)}
        catch{this.historyCache.set(id,false)}
      }
      return this.historyCache.get(id);
    });
  }
  deletableHistory(){
    const active=new Set([this.head()?.version,...Object.values(this.head()?.assignments||{})]);
    return this.history().filter(id=>!active.has(id));
  }
  deleteVersion(version){
    return this.locked(()=>{
      const dir=this.revision(version);
      if(this.head()?.version===version)throw Error('当前生效版本不能删除');
      if(Object.values(this.head()?.assignments||{}).includes(version))throw Error('仍在应用的历史方案不能删除');
      if(!fs.existsSync(dir))throw Error('历史版本不存在');
      const files=fs.readdirSync(dir).sort();
      if(!['["SOP.md","workflow.json"]','["岗位SOP.md","流程方案.json"]'].includes(JSON.stringify(files)))throw Error('历史版本目录包含未知文件');
      for(const file of files)fs.unlinkSync(path.join(dir,file));
      fs.rmdirSync(dir);
      this.historyCache?.delete(version);
      return this.history();
    });
  }
  deleteUnusedHistory(){
    return this.locked(()=>{
      const selected=this.deletableHistory();
      for(const id of selected){
        const files=fs.readdirSync(this.revision(id)).sort();
        if(!['["SOP.md","workflow.json"]','["岗位SOP.md","流程方案.json"]'].includes(JSON.stringify(files)))throw Error('历史版本目录包含未知文件');
      }
      for(const id of selected){
        const dir=this.revision(id);
        fs.unlinkSync(sopFile(dir));fs.unlinkSync(workflowFile(dir));fs.rmdirSync(dir);
        this.historyCache?.delete(id);
      }
      return {deleted:selected.length,versions:this.history()};
    });
  }
  roster(){
    const st=fs.statSync(this.source), stamp=[st.ino,st.size,st.mtimeMs].join(':');
    if(this.stamp!==stamp){
      const script=fileURLToPath(new URL('./roster.py',import.meta.url));
      const data=JSON.parse(execFileSync('python3',[script,this.source],{timeout:10000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}));
      const snapshot=JSON.stringify(data);
      if(this.lastRoster!==snapshot){atomic(path.join(this.dir,'last-roster.json'),snapshot);this.lastRoster=snapshot}
      this.cached=data;this.stamp=stamp;
    }
    return this.cached;
  }
  activate(version,base,source){
    const dir=this.revision(version),stage=dir+'.tmp';
    if(fs.existsSync(stage))fs.renameSync(stage,dir);
    if(this.head()?.version===version)return;
    if((this.head()?.version??null)!==base)throw Error('CONFLICT');
    const previous=this.head()||{};
    const assignments={...(previous.assignments||{company:base})};
    const scope=this.loadVersion(version).doc.scope;
    if(scope.type==='company')assignments.company=version;
    else for(const target of scope.targetIds)assignments[scope.type+':'+target]=version;
    atomic(path.join(this.dir,'current.json'),JSON.stringify({version,source,assignments}));
  }
  readProfile(id){const n=this.current().doc.nodes.find(n=>n.id===id);if(!n)throw Error('节点不存在');return readProfile(this.source,n)}
  save(doc,base,source='editor'){
    validate(doc);for(const n of doc.nodes)validateProfile(n);
    return this.locked(()=>{
      if((this.head()?.version??null)!==base)throw Error('CONFLICT');
      // Recovery sorts revisions by timestamp. Consecutive commits may share a clock tick.
      const timestamp=Math.max(Date.now(),base?Number(base.split('-')[0])+1:0);
      const version=timestamp+'-'+randomUUID().slice(0,8),dir=this.revision(version),stage=dir+'.tmp';
      fs.mkdirSync(stage,{mode:0o700});
      try{
        fs.writeFileSync(path.join(stage,'流程方案.json'),JSON.stringify(doc,null,2),{mode:0o600});
        fs.writeFileSync(path.join(stage,'岗位SOP.md'),'# SOP · '+version+'\n\n'+sop(doc)+'\n',{mode:0o600});
        validate(read(workflowFile(stage)));
        if(source==='editor')commitProfiles({source:this.source,dir:this.dir,doc,previous:base?this.loadVersion(base).doc:null,version,base},()=>this.activate(version,base,source));
        else this.activate(version,base,source);
      }finally{if(!hasPendingProfiles(this.dir))fs.rmSync(stage,{recursive:true,force:true})}
      return version;
    });
  }
  sync(){
    const roster=this.roster(), old=this.current();
    if(this.syncedVersion===old.version&&this.syncedStamp===this.stamp)return old;
    const doc=reconcile(old.doc,roster);
    const version=!old.version||JSON.stringify(doc)!==JSON.stringify(old.doc)?this.save(doc,old.version,'roster'):old.version;
    this.syncedStamp=this.stamp;this.syncedVersion=version;return {doc,version};
  }
  snapshot(force=false){
    if(force){this.stamp=undefined;this.recovery=''}
    let active,roster,warning=this.recovery||'';
    try{active=this.sync();roster=this.roster();warning=this.recovery||''}
    catch(e){
      active=this.current();if(!active.version)throw e;
      if(!this.cached){
        try{this.cached=read(path.join(this.dir,'last-roster.json'))}catch{/* The published staff nodes also carry names and grouping. */}
      }
      roster=this.cached||{
        sections:active.doc.nodes.filter(n=>n.id.startsWith('dept-sec-')).map(n=>({id:n.id.slice(5),name:n.name})),
        bots:active.doc.nodes.filter(n=>n.id.startsWith('staff-')).map(n=>({id:n.bot,name:n.name,section:n.parent.startsWith('dept-sec-')?n.parent.slice(5):null}))
      };
      roster={...roster,bots:roster.bots.map(({status,...bot})=>bot)};
      warning='自动同步暂停：'+diagnostic(e)+'。正在显示已发布流程和最近可用名册。';
    }
    return {...active,bots:roster.bots,sections:roster.sections,warning};
  }
  publish(doc,base){
    this.sync();
    const roster=this.roster(),scope=validate(doc).scope;
    const valid=new Set(scope.type==='section'?roster.sections.map(x=>x.id):scope.type==='bot'?roster.bots.map(x=>x.id):scope.type==='room'?roster.rooms.map(x=>x.id):[]);
    if(scope.type!=='company'&&scope.targetIds.some(id=>!valid.has(id)&&scope.type!=='room'))throw Error('方案应用目标已从名册移除');
    return this.save(reconcile(doc,roster),base);
  }
  prompt(session){
    const active=this.snapshot(),bot=this.cached?.owners?.[session]||active.doc.nodes.find(n=>n.id.startsWith('staff-')&&n.bot===session)?.bot;
    if(!bot)return null;
    const roster=this.cached,b=roster.bots.find(row=>row.id===bot),assigned=this.head()?.assignments||{};
    const room=roster.sessionRooms?.[session];
    const version=assigned[room&&'room:'+room]||assigned['bot:'+bot]||assigned[b?.section&&'section:'+b.section]||assigned.company||active.version;
    const {doc}=version===active.version?active:this.loadVersion(version);
    return {name:'dsh-work',interpolate:false,text:'开工前核对以下生效流程，依次满足前置与门禁并记录交接。版本 '+version+'\n'+sop(doc,bot)};
  }
}
