import fs from 'node:fs';
import path from 'node:path';
import {Store} from './lib/store.js';
import {serve} from './lib/server.js';
import {installDispatchHost} from './lib/dispatch.js';
export const name='dsh-work';
export const inject=['sessionController','systemPrompt'];

export function apply(ctx,config={}){
  const store=new Store(config);
  const logger=ctx.logger?.('dsh-work')||console;
  function sync(){
    try{store.sync()}catch(e){logger.warn('DSH-Work: roster sync unavailable ('+(e.code||'state')+')')}
  }
  // The editor may already be running from the standalone CLI. The prompt hook
  // always reads the local version store, never a service discovered by port.
  const server=config.editor===false?null:serve(store);
  server?.on('error',e=>logger.warn('DSH-Work editor: '+e.code));
  installDispatchHost(ctx,store);
  sync();
  let pending,watcher;
  try{watcher=fs.watch(path.dirname(store.source),(_,file)=>{if(file===path.basename(store.source)){clearTimeout(pending);pending=setTimeout(sync,200)}})}catch{logger.warn('Roster watcher unavailable; periodic sync remains active')}
  const timer=setInterval(sync,10000);timer.unref?.();
  ctx.on('system-prompt/assemble',async(assembly,context,next)=>{
    const built=await next(),session=context?.agent?.id||context?.agent?.session?.id;
    if(!session)return built;
    let section;
    try {
      section=store.prompt(session);
    } catch (error) {
      // Roster outages must not block unrelated DSH sessions. A known employee
      // must not receive a fabricated current workflow when its store is down.
      if(store.cached?.owners[session])throw new Error('DSH-Work: current SOP unavailable');
      logger.warn('DSH-Work: could not resolve session membership');
      return built;
    }
    return section?{...built,sections:[...(built?.sections||[]).filter(s=>s.name!==name),section]}:built;
  });
  ctx.effect(()=>()=>{clearInterval(timer);clearTimeout(pending);watcher?.close();if(server?.listening)server.close()});
}
