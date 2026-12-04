import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {aiRoute,modelInput} from '../lib/ai.js';
import {layerView,previewPatch} from '../web/ai-patch.js';
import {node} from '../lib/model.js';
import {normalize} from '../web/graph.js';
function scene(){
  const nodes=[node('root',null,'全局'),node('level','root','审阅'),node('a','level','收集',{input:'输入文本',bot:'hidden-assignment'}),node('b','level','交付',{prompt:'hidden-prompt'}),
    node('outside','root','hidden-outside'),node('nested','a','hidden-descendant')];
  const edges=[{id:'connection',from:'a',to:'b',kind:'transition',label:'提交',condition:'检查完成',artifact:'清单'}];
  return {doc:normalize({schema:1,nodes,edges}),current:'level',selected:'a',selectedEdge:null};
}
test('only current layer aliases and selected detail are sent',()=>{
  const state=scene(), {context}=layerView(state), submitted=JSON.stringify(context);
  for(const disallowed of ['hidden-','connection','nested','outside','assignment','prompt'])assert.ok(!submitted.includes(disallowed));
  assert.equal(context.nodes[0].ref,'n1');assert.equal(context.nodes[0].input,'输入文本');assert.equal(context.nodes[1].input,undefined);
  assert.equal(context.edges[0].condition,undefined);
  const fields=modelInput('polish',{field:'prompt',text:'写得简短',context:{layer:'审阅',target:'收集',bot:'hidden',other:'hidden'}});
  assert.ok(!JSON.stringify(fields).includes('hidden'));
  state.selectedEdge='connection';assert.equal(layerView(state).context.edges[0].condition,'检查完成');
  state.doc.nodes[0].localOnly=true;assert.throws(()=>layerView(state),/仅限本机/);
});
test('allowed sequential proposal is atomic, normalizes, and preserves unrelated data',()=>{
  const state=scene(), original=structuredClone(state.doc);
  const proposed=previewPatch(state,[
    {op:'add',path:'/nodes/-',value:{ref:'new1',type:'event',name:'验收',x:-5,y:20}},
    {op:'add',path:'/edges/-',value:{from:'n1',to:'new1',artifact:'单据'}},
    {op:'replace',path:'/edges/e1/condition',value:'完成时'},
    {op:'replace',path:'/nodes/n1/x',value:44},{op:'replace',path:'/layer/gate',value:'总验收'},
  ]);
  assert.equal(proposed.changes.length,5);assert.deepEqual(state.doc,original);
  const added=proposed.doc.nodes.find(n=>n.name==='验收'&&n.type==='event');
  assert.equal(proposed.doc.edges[1].to,added.id);assert.equal(added.parent,'level');
  assert.equal(proposed.doc.nodes.find(n=>n.id==='level').gate,'总验收');
  assert.equal(proposed.doc.nodes.find(n=>n.id==='a').bot,'hidden-assignment');assert.deepEqual(proposed.doc,normalize(structuredClone(proposed.doc)));
});
test('rejects unknown paths, roles, permissions, deletes, cross-layer references and invalid values',()=>{
  const state=scene();
  for(const op of [
    {op:'remove',path:'/nodes/n1',value:''},{op:'replace',path:'/nodes/outside/gate',value:'bad'},
    {op:'replace',path:'/nodes/n1/description',value:'bad'},{op:'replace',path:'/nodes/n1/bot',value:'bad'},
    {op:'replace',path:'/nodes/n1/parent',value:'bad'},{op:'replace',path:'/nodes/n1/x',value:Infinity},
    {op:'replace',path:'/nodes/n1/name',value:' '},{op:'replace',path:'/nodes/n1/gate',value:{}},
    {op:'add',path:'/nodes/-',value:{ref:'new1',type:'event',name:'测试',x:1,y:2,permissions:[]}},
    {op:'add',path:'/edges/-',value:{from:'n1',to:'outside'}},{op:'add',path:'/edges/-',value:{from:'n1',to:'n1'}},
    {op:'add',path:'/__proto__/x',value:2}
  ])assert.throws(()=>previewPatch(state,[{op:'replace',path:'/nodes/n1/gate',value:'临时'},op]));
  assert.equal(state.doc.nodes[2].gate,'');assert.throws(()=>previewPatch({...state,readOnly:true},[{op:'replace',path:'/layer/gate',value:'x'}]));
  const before=layerView(state).signature;state.doc.nodes[2].gate='有人已编辑';assert.notEqual(before,layerView(state).signature);
  state.doc.nodes[2].id='dept-managed';state.doc.edges[0].from='dept-managed';
  assert.throws(()=>previewPatch(state,[{op:'replace',path:'/nodes/n1/name',value:'改名'}]),/名册/);
});
const listen=async handler=>{
  const server=http.createServer(handler);await new Promise(r=>server.listen(0,'127.0.0.1',r));
  return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(r=>server.close(r))};
};
test('same-origin proxy reads server-local config and neither forwards arbitrary inputs nor exposes keys',async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'dsh-ai-test-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const calls=[];
  const provider=await listen(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    calls.push({auth:req.headers.authorization,body:JSON.parse(Buffer.concat(chunks).toString())});
    res.end(JSON.stringify({choices:[{message:{content:'{"text":"新文本"}'}}]}));
  });t.after(provider.close);
  const previous=process.env.DSH_WORK_AI_CONFIG;process.env.DSH_WORK_AI_CONFIG=path.join(dir,'ai.json');
  t.after(()=>{if(previous===undefined)delete process.env.DSH_WORK_AI_CONFIG;else process.env.DSH_WORK_AI_CONFIG=previous});
  await fs.writeFile(process.env.DSH_WORK_AI_CONFIG,JSON.stringify({baseURL:provider.url+'/v1',model:'test-only',apiKey:'test-value'}));
  const app=await listen((req,res)=>aiRoute(req,res,{},req.url,'http://'+req.headers.host));t.after(app.close);
  const post=async(origin,body)=>fetch(app.url+'/api/ai/polish',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const input={field:'name',text:'旧值',context:{target:'节点',secret:'must-not-transmit'},model:'forbidden',baseURL:'forbidden'};
  assert.equal((await post('https://elsewhere.invalid',input)).status,403);
  const cred=await post(app.url,{...input,text:'验证码：123456'});assert.equal(cred.status,400);assert.equal(calls.length,0);
  const result=await post(app.url,input);assert.equal(result.status,200);assert.deepEqual(await result.json(),{text:'新文本'});
  assert.equal(calls[0].body.model,'test-only');assert.equal(calls[0].auth,'Bearer test-value');
  assert.ok(!JSON.stringify(calls[0].body).includes('must-not-transmit'));
  const config=await (await fetch(app.url+'/api/ai/status')).json();assert.deepEqual(config,{configured:true,model:'test-only'});
});
