import {Dispatch} from './dispatch.js';
import {aiRoute} from './ai.js';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {diagnostic} from './store.js';
const web=fileURLToPath(new URL('../web/',import.meta.url));
export function serve(store){
  const dispatch=new Dispatch(store);
  const srv=http.createServer(async(req,res)=>{
    const port=srv.address().port;
    const origins=['127.0.0.1','localhost'].map(h=>'http://'+h+':'+port);
    const origin='http://'+req.headers.host;
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self' http://127.0.0.1:8787 http://localhost:8787");
    const send=(status,content,type='application/json')=>{res.writeHead(status,{'Content-Type':type+'; charset=utf-8'});res.end(type==='application/json'?JSON.stringify(content):content)};
    if(!origins.includes(origin))return send(403,{error:'需要本机入口'});
    try{
      const url=new URL(req.url,origin),route=url.pathname;
      if(await dispatch.handle(req,res,route,origin,send))return;
      if(await aiRoute(req,res,store,route,origin))return;
      if(req.method==='GET'&&route==='/api/profile')return send(200,store.readProfile(url.searchParams.get('node')));
      if(req.method==='GET'&&route==='/api/current'){
        return send(200,store.snapshot(url.searchParams.get('refresh')==='1'));
      }
      if(req.method==='GET'&&route==='/api/versions')return send(200,{versions:store.history(),deletable:store.deletableHistory()});
      if(req.method==='POST'&&route==='/api/version/delete'){
        if(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json')return send(403,{error:'需要同源 JSON 请求'});
        const chunks=[];let bytes=0;for await(const part of req){bytes+=part.length;if(bytes>1024)return send(413,{error:'请求过大'});chunks.push(part)}
        const {id,confirm}=JSON.parse(Buffer.concat(chunks).toString());
        if(confirm!==id||typeof id!=='string')return send(400,{error:'删除确认无效'});
        return send(200,{versions:store.deleteVersion(id)});
      }
      if(req.method==='POST'&&route==='/api/versions/clear'){
        if(req.headers.origin!==origin||req.headers['content-type']?.split(';')[0]!=='application/json')return send(403,{error:'需要同源 JSON 请求'});
        const chunks=[];let bytes=0;for await(const part of req){bytes+=part.length;if(bytes>256)return send(413,{error:'请求过大'});chunks.push(part)}
        const input=JSON.parse(Buffer.concat(chunks).toString());
        if(input.confirmation!=='delete-unused-history')return send(400,{error:'删除确认无效'});
        return send(200,store.deleteUnusedHistory());
      }
      if(req.method==='GET'&&route==='/api/version')return send(200,store.loadVersion(url.searchParams.get('id')));
      if(req.method==='GET'&&route==='/api/sop'){
        const version=url.searchParams.get('id')||store.current().version;
        return send(200,store.markdown(version),'text/markdown');
      }
      if(req.method==='POST'&&route==='/api/publish'){
        if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'需要同源 JSON 请求'});
        const chunks=[];let bytes=0;for await(const part of req){bytes+=part.length;if(bytes>4*1024*1024)return send(413,{error:'文档过大'});chunks.push(part)}
        const {doc,base}=JSON.parse(Buffer.concat(chunks).toString());
        return send(200,{version:store.publish(doc,base)});
      }
      const assets={'/profiles.js':['profiles.js','application/javascript'],'/dispatch.js':['dispatch.js','application/javascript'],'/ai.js':['ai.js','application/javascript'],'/ai-patch.js':['ai-patch.js','application/javascript'],'/ai.css':['ai.css','text/css'],'/routes.js':['routes.js','application/javascript'],'/camera.js':['camera.js','application/javascript'],'/graph.js':['graph.js','application/javascript'],'/selection.js':['selection.js','application/javascript'],'/search.js':['search.js','application/javascript'],'/minimap.js':['minimap.js','application/javascript'],'/':['index.html','text/html'],'/editor.js':['editor.js','application/javascript'],'/editor.css':['editor.css','text/css']};
      if(req.method==='GET'&&Object.hasOwn(assets,route)){const [file,type]=assets[route];return send(200,fs.readFileSync(path.join(web,file)),type)}
      send(404,{error:'无此入口'});
    }catch(err){
      if(err.message==='CONFLICT')return send(409,{error:'版本已变化。先导出草稿，重新载入后合并。'});
      send(req.method==='GET'?503:400,{error:diagnostic(err)});
    }
  });
  srv.listen(store.port,'127.0.0.1');return srv;
}
