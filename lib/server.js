import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {sop} from './model.js';
const web=fileURLToPath(new URL('../web/',import.meta.url));
export function serve(store){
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
      if(req.method==='GET'&&route==='/api/current'){
        const v=store.sync(),r=store.roster();return send(200,{...v,sections:r.sections,bots:r.bots});
      }
      if(req.method==='GET'&&route==='/api/sop'){const v=store.sync();return send(200,'# SOP · '+v.version+'\n\n'+sop(v.doc),'text/markdown')}
      if(req.method==='POST'&&route==='/api/publish'){
        if(req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'需要同源 JSON 请求'});
        const chunks=[];let bytes=0;for await(const part of req){bytes+=part.length;if(bytes>4*1024*1024)return send(413,{error:'文档过大'});chunks.push(part)}
        const {doc,base}=JSON.parse(Buffer.concat(chunks).toString());
        return send(200,{version:store.publish(doc,base)});
      }
      const assets={'/graph.js':['graph.js','application/javascript'],'/':['index.html','text/html'],'/editor.js':['editor.js','application/javascript'],'/editor.css':['editor.css','text/css']};
      if(req.method==='GET'&&Object.hasOwn(assets,route)){const [file,type]=assets[route];return send(200,fs.readFileSync(path.join(web,file)),type)}
      send(404,{error:'无此入口'});
    }catch(err){
      if(err.message==='CONFLICT')return send(409,{error:'版本已变化。先导出草稿，重新载入后合并。'});
      send(req.method==='GET'?503:400,{error:req.method==='GET'?'名册或流程暂不可读':(/^[\u3400-\u9fff A-Z]+$/.test(err.message)?err.message:'发布数据无效')});
    }
  });
  srv.listen(store.port,'127.0.0.1');return srv;
}
