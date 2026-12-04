import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID, createHash} from 'node:crypto';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const receiptDir = store => path.join(store.dir, 'dispatch-receipts');
const socket = store => path.join(store.dir, 'dispatch.sock');
const problem = (message,status=400) => Object.assign(new Error(message), {status, publicMessage:message});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function records(store) {
  const dir=receiptDir(store);
  fs.mkdirSync(dir,{mode:0o700,recursive:true});
  return dir;
}
function save(store, receipt) {
  const file=path.join(records(store),receipt.id+'.json');
  const temp=file+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(temp, JSON.stringify(receipt), {mode:0o600, flag:'wx'});
  fs.renameSync(temp,file);
}
function get(store,id) {
  if(!uuid.test(id)) throw problem('回执编号无效');
  try{return read(path.join(records(store),id+'.json'))}catch(error){if(error.code==='ENOENT')return null;throw error}
}
function external(receipt){const {signature,...fields}=receipt;return fields}
async function body(req,limit) {
  const chunks=[];let size=0;
  for await(const part of req){size+=part.length;if(size>limit)throw problem('请求过大',413);chunks.push(part)}
  try{return JSON.parse(Buffer.concat(chunks).toString())}catch{throw problem('请求格式无效')}
}
function normalize(input) {
  if(!input||!uuid.test(input.id)||typeof input.bot!=='string'||input.bot.length>100)throw problem('请选择有效员工');
  if(!['order','trial'].includes(input.kind)||typeof input.text!=='string'||!input.text.trim()||input.text.length>3000)throw problem('指令应为 1 至 3000 字');
  if(input.confirmation!==(input.kind==='order'?'native-model-and-tools':'local-no-tools'))throw problem('请确认本次派单的执行方式');
  if(input.kind==='trial'&&(typeof input.version!=='string'||!/^\d+-[a-f0-9]{8}$/.test(input.version)))throw problem('需要已发布的 SOP 版本');
  return {id:input.id,bot:input.bot,kind:input.kind,text:input.text.trim(),version:input.kind==='trial'?input.version:null};
}

// MLX-Serve exposes on-disk bytes and its engine. Only that local inference API
// receives the SOP and the question. No route, tools, or credentials from the Bot are used.
export async function localTrial(sop,question,signal) {
  const port=Number(process.env.DSH_WORK_MLX_PORT||11234);
  if(!Number.isInteger(port)||port<1||port>65535)throw problem('本机 MLX 端口无效');
  const base='http://127.0.0.1:'+port+'/v1/';
  const answer=await fetch(base+'models',{signal,redirect:'error'});
  if(!answer.ok)throw problem('本机 MLX 模型目录不可用',503);
  const items=(await answer.json()).data;
  if(!Array.isArray(items))throw problem('本机 MLX 模型目录无效',503);
  const candidates=items.filter(m=>m.owned_by==='mlx-serve'&&m.engines?.includes('mlx')&&m.capabilities?.includes('chat')&&m.bytes_on_disk>0);
  const model=candidates.find(m=>m.loaded) || (!items.some(m=>m.loaded)&&candidates.filter(m=>m.bytes_on_disk<=10e9).sort((a,b)=>a.bytes_on_disk-b.bytes_on_disk)[0]);
  if(!model)throw problem('没有可用于本机试跑的 MLX 聊天模型',503);
  const response=await fetch(base+'chat/completions',{method:'POST',signal,redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model:model.id,messages:[{role:'system',content:sop},{role:'user',content:question}],stream:false,temperature:0,max_tokens:1600})});
  if(!response.ok)throw problem('本机 MLX 试跑失败',503);
  const choice=(await response.json()).choices?.[0];
  const text=choice?.message?.content;
  if(choice?.finish_reason!=='stop'||typeof text!=='string'||!text.trim()||choice.message.tool_calls?.length)throw problem('本机模型没有返回完整文本',503);
  return {model:model.id,answer:text.trim().slice(0,6000)};
}

export function createHostDispatcher(ctx,store) {
  const pending=new Map(),turns=new Map(), activeTrials=new Map();
  const controller=ctx.sessionController;
  const update=(r,patch)=>{Object.assign(r,patch,{updatedAt:Date.now()});save(store,r)};
  // A worker restart cannot prove whether a prior IPC request reached the model.
  for(const file of fs.readdirSync(records(store)).filter(f=>f.endsWith('.json'))){
    const r=read(path.join(receiptDir(store),file));
    if(['submitting','accepted','received','testing'].includes(r.status))update(r,{status:'unknown',detail:'宿主重启，需在 DSH 原会话核对'});
  }
  const disposeEvent=ctx.on('session/event',(session,event)=>{
    const sid=session.id, data=event.data||{};
    if(event.type==='turn/start')turns.set(sid,data.turn);
    if(event.type==='user/message'){
      const r=pending.get(data.source?.rpcId);
      if(r&&r.sessionId===sid)update(r,{status:'received',turn:turns.get(sid)??null,detail:'DSH 会话已收到本条指令'});
    }
    if(event.type==='turn/end'){
      for(const r of pending.values())if(r.sessionId===sid&&r.turn===data.turn){
        update(r,{status:data.reason?.kind==='completed'?'answered':'ended',detail:data.reason?.kind==='completed'?'DSH 回合结束，交付待核验':'DSH 回合中止或未完成'});
        pending.delete(r.id);
      }
      turns.delete(sid);
    }
  });
  async function submit(raw) {
    const input=normalize(raw), signature=digest(input), previous=get(store,input.id);
    if(previous){if(previous.signature!==signature)throw problem('回执编号已用于其他指令',409);return external(previous)}
    const bot=store.roster().bots.find(x=>x.id===input.bot);
    if(!bot)throw problem('目标员工已从最新名册移除',409);
    if(input.kind==='trial'&&store.current().version!==input.version)throw problem('已发布版本发生变化，请重新打开员工节点',409);
    if(input.kind==='trial'&&activeTrials.size)throw problem('另一项本机试跑正在运行',409);
    if(!controller?.resolveAgent||!controller?.prompt)throw problem('DSH 会话控制器尚未就绪',503);
    const r={id:input.id,signature,kind:input.kind,bot:bot.id,name:bot.name,section:bot.section,sessionId:bot.sessionId||bot.id,version:input.version,
      createdAt:Date.now(),updatedAt:Date.now(),title:input.text.slice(0,120),status:input.kind==='order'?'submitting':'testing'};
    save(store,r);
    if(input.kind==='order'){
      pending.set(r.id,r);
      try{
        const result=await controller.prompt({requestId:r.id,sessionId:r.sessionId,mode:'queue',content:[{type:'text',text:input.text}]},AbortSignal.timeout(20000));
        if(result?.accepted!==true)throw Error('not accepted');
        if(r.status==='submitting')update(r,{status:'accepted',detail:'DSH 已接受，等待会话接收'});
      }catch{if(r.status==='submitting')update(r,{status:'unknown',detail:'未取得 DSH 接单回执，请先核对原会话'});}
    }else{
      const abort=new AbortController();activeTrials.set(r.id,abort);
      const signal=AbortSignal.any([abort.signal,AbortSignal.timeout(120000)]);
      void (async()=>{
        try{
          const {agent}=await controller.resolveAgent(r.sessionId);
          if(!agent||agent.id!==r.sessionId)throw problem('无法解析目标员工的 DSH 会话',503);
          const assembly=await agent.ctx.systemPrompt.assemble({agent,scope:agent,signal});
          const section=assembly.sections?.find(s=>s.name==='dsh-work');
          const expected=store.prompt(r.sessionId);
          if(!section?.text||!expected||section.text!==expected.text||store.current().version!==r.version)throw problem('目标会话未装配所选版本的 SOP',409);
          const result=await localTrial(section.text,input.text,signal);
          update(r,{...result,status:'review',detail:'已用目标会话实际装配的 SOP 在本机生成答复，待核验'});
        }catch(e){update(r,{status:'failed',detail:e.publicMessage||'本机试跑中断或超时'});}
        finally{activeTrials.delete(r.id)}
      })();
    }
    return external(r);
  }
  return {submit,close(){disposeEvent?.();for(const abort of activeTrials.values())abort.abort()}};
}

export function installDispatchHost(ctx,store) {
  if(!ctx.sessionController)return;
  ctx.effect(()=>{
    let worker;
    const endpoint=socket(store);
    const server=http.createServer(async(req,res)=>{
      const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value))};
      if(req.method==='POST'&&req.url==='/profiles'){
        try{
          const input=await body(req,512000);
          const apply=globalThis[Symbol.for('ds-bot.dsh-work.native.v1')];
          if(typeof apply!=='function')return send(503,{error:'DSH 原生写回桥接尚未就绪'});
          return send(200,await apply(input.plans));
        }catch{return send(503,{error:'DSH 原生写回失败'});}
      }
      if(req.method!=='POST'||req.url!=='/submit'||!worker)return send(404,{error:'宿主入口不可用'});
      try{send(200,await worker.submit(await body(req,20000)))}catch(e){send(e.status||503,{error:e.publicMessage||'宿主派发服务不可用'})}
    });
    let disposed=false,retried=false;
    const start=()=>{if(!disposed)server.listen(endpoint,()=>{fs.chmodSync(endpoint,0o600);worker=createHostDispatcher(ctx,store)})};
    server.on('error',error=>{
      if(error.code!=='EADDRINUSE'||retried||disposed)return;
      retried=true;
      // Only remove a stale socket after a failed connection and an inode check.
      let before;try{before=fs.lstatSync(endpoint)}catch{return}
      if(!before.isSocket()||before.uid!==process.getuid?.())return;
      const probe=http.get({socketPath:endpoint,path:'/'},response=>response.resume());
      probe.on('error',e=>{try{if(!disposed&&e.code==='ECONNREFUSED'&&fs.lstatSync(endpoint).ino===before.ino){fs.unlinkSync(endpoint);start()}}catch{}});
    });
    start();
    return ()=>{disposed=true;worker?.close();if(server.listening)server.close()};
  });
}

export class Dispatch {
  constructor(store){this.store=store}
  async handle(req,res,route,origin,send){
    if(!['/api/dispatch','/api/dispatch/receipts'].includes(route))return false;
    try{
      if(route.endsWith('/receipts')&&req.method==='GET'){
        const url=new URL(req.url,origin),id=url.searchParams.get('id');
        if(id){const r=get(this.store,id);send(r?200:404,r?external(r):{error:'没有该回执'});return true}
        const start=new Date().setHours(0,0,0,0);
        const receipts=fs.readdirSync(records(this.store)).filter(f=>f.endsWith('.json')).map(f=>read(path.join(receiptDir(this.store),f)))
          .filter(r=>r.createdAt>=start).sort((a,b)=>b.createdAt-a.createdAt).slice(0,100).map(external);
        send(200,{receipts});return true;
      }
      if(req.method!=='POST'||route!=='/api/dispatch')throw problem('请求方法无效',405);
      if(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json')throw problem('需要本机同源 JSON 请求',403);
      const value=await body(req,20000);normalize(value);
      const reply=await new Promise((resolve,reject)=>{
        const request=http.request({socketPath:socket(this.store),path:'/submit',method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(25000)},async upstream=>{
          try{resolve({status:upstream.statusCode,value:await body(upstream,64000)})}catch(e){reject(e)}
        });
        request.on('error',()=>reject(problem('无法连接 DSH 派发宿主，请核对已启用的插件及原单回执',503)));request.end(JSON.stringify(value));
      });
      send(reply.status,reply.value);
    }catch(e){send(e.status||503,{error:e.publicMessage||'无法读取派单回执'})}
    return true;
  }
}
