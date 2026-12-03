import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {empty,validate,reconcile,sop} from './model.js';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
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
    if(!fs.existsSync(path.join(dir,'SOP.md')))throw Error('版本的 SOP 文件缺失');
    return {version,doc:validate(read(path.join(dir,'workflow.json')))};
  }
  current(){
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
  save(doc,base,source='editor'){
    validate(doc);
    return this.locked(()=>{
      if((this.head()?.version??null)!==base)throw Error('CONFLICT');
      const version=Date.now()+'-'+randomUUID().slice(0,8),dir=this.revision(version),stage=dir+'.tmp';
      fs.mkdirSync(stage,{mode:0o700});
      try{
        fs.writeFileSync(path.join(stage,'workflow.json'),JSON.stringify(doc,null,2),{mode:0o600});
        fs.writeFileSync(path.join(stage,'SOP.md'),'# SOP · '+version+'\n\n'+sop(doc)+'\n',{mode:0o600});
        validate(read(path.join(stage,'workflow.json')));
        fs.renameSync(stage,dir);
        atomic(path.join(this.dir,'current.json'),JSON.stringify({version,source}));
      }finally{fs.rmSync(stage,{recursive:true,force:true})}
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
      warning='自动同步暂停：'+diagnostic(e)+'。正在显示已发布流程和最近可用名册。';
    }
    return {...active,bots:roster.bots,sections:roster.sections,warning};
  }
  publish(doc,base){
    this.sync();
    return this.save(reconcile(validate(doc),this.roster()),base);
  }
  prompt(session){
    const {doc,version}=this.snapshot();
    const bot=this.cached?.owners?.[session]||doc.nodes.find(n=>n.id.startsWith('staff-')&&n.bot===session)?.bot;
    if(!bot)return null;
    return {name:'dsh-work',interpolate:false,text:'开工前核对以下生效流程，依次满足前置与门禁并记录交接。版本 '+version+'\n'+sop(doc,bot)};
  }
}
