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
  current(){const h=this.head();return h?{version:h.version,doc:read(path.join(this.revision(h.version),'workflow.json'))}:{version:null,doc:empty()}}
  roster(){
    const st=fs.statSync(this.source), stamp=[st.ino,st.size,st.mtimeMs].join(':');
    if(this.stamp!==stamp){
      const script=fileURLToPath(new URL('./roster.py',import.meta.url));
      const data=JSON.parse(execFileSync('python3',[script,this.source],{timeout:10000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']}));
      this.cached=data;this.stamp=stamp;
    }
    return this.cached;
  }
  save(doc,base,source='editor'){
    validate(doc);
    const lock=path.join(this.dir,'publish.lock');
    let fd;try{fd=fs.openSync(lock,'wx',0o600)}catch(e){if(e.code==='EEXIST')throw Error('CONFLICT');throw e}
    try{
      if((this.head()?.version??null)!==base)throw Error('CONFLICT');
      const version=Date.now()+'-'+randomUUID().slice(0,8);
      const dir=this.revision(version);
      fs.mkdirSync(dir,{mode:0o700});
      fs.writeFileSync(path.join(dir,'workflow.json'),JSON.stringify(doc,null,2),{mode:0o600});
      fs.writeFileSync(path.join(dir,'SOP.md'),'# SOP · '+version+'\n\n'+sop(doc)+'\n',{mode:0o600});
      atomic(path.join(this.dir,'current.json'),JSON.stringify({version,source}));
      return version;
    }finally{fs.closeSync(fd);fs.unlinkSync(lock)}
  }
  sync(){
    const roster=this.roster(), old=this.current();
    if(this.syncedVersion===old.version&&this.syncedStamp===this.stamp)return old;
    const doc=reconcile(old.doc,roster);
    const version=!old.version||JSON.stringify(doc)!==JSON.stringify(old.doc)?this.save(doc,old.version,'roster'):old.version;
    this.syncedStamp=this.stamp;this.syncedVersion=version;return {doc,version};
  }
  publish(doc,base){
    this.sync();
    return this.save(reconcile(validate(doc),this.roster()),base);
  }
  prompt(session){
    const {doc,version}=this.sync(), bot=this.roster().owners[session];
    if(!bot)return null;
    return {name:'dsh-work',interpolate:false,text:'开工前核对以下生效流程，依次满足前置与门禁并记录交接。版本 '+version+'\n'+sop(doc,bot)};
  }
}
