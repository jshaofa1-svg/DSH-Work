import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {Store} from '../lib/store.js';
import {node,validate} from '../lib/model.js';
import {apply} from '../index.js';
import {serve} from '../lib/server.js';

function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-work-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const source=path.join(dir,'state.json'), id='session-'+randomUUID(), session='session-'+randomUUID();
  const state={sections:[{id:'sec-11111111',name:'Editorial'},{id:'sec-22222222',name:'Operations'}],
    bots:{[id]:{id,name:'Reviewer',sectionId:'sec-11111111',instructions:'PRIVATE_SENTINEL'}},
    rooms:{room:{sessions:{[id]:session}}},secretRequests:{value:'PRIVATE_SENTINEL'}};
  function write(){fs.writeFileSync(source+'.tmp',JSON.stringify(state));fs.renameSync(source+'.tmp',source)}
  write();return {options:{dir:path.join(dir,'workflows'),source,port:0,editor:false},state,write,id,session};
}
test('nested SOP, atomic versioning, roster addition and transfer preserve editable gates',t=>{
  const f=fixture(t),s=new Store(f.options),v=s.sync();
  const emp=v.doc.nodes.find(n=>n.id.startsWith('staff-'));let parent=emp.id;
  for(let i=0;i<8;i++){const id='stage-'+i;v.doc.nodes.push(node(id,parent,'Stage '+i,{bot:f.id,gate:'gate-'+i}));parent=id}
  const saved=s.publish(v.doc,v.version);assert.throws(()=>s.publish(v.doc,v.version),/CONFLICT/);
  const text=s.prompt(f.session).text;assert.match(text,/gate-7/);assert.match(text,/Editorial/);assert.ok(!text.includes('PRIVATE_SENTINEL'));
  assert.match(fs.readFileSync(path.join(s.revision(saved),'岗位SOP.md'),'utf8'),/Stage 7/);
  const previous=fs.readFileSync(path.join(s.revision(saved),'流程方案.json'),'utf8');
  f.state.bots[f.id].sectionId='sec-22222222';const id='session-'+randomUUID();f.state.bots[id]={id,name:'Assistant',sectionId:'sec-11111111'};f.write();
  const next=s.sync();assert.notEqual(next.version,saved);assert.equal(next.doc.nodes.find(n=>n.id===emp.id).parent,'dept-sec-22222222');
  assert.match(s.prompt(f.session).text,/Operations/);assert.match(s.prompt(id).text,/岗位执行与验收/);
  assert.equal(fs.readFileSync(path.join(s.revision(saved),'流程方案.json'),'utf8'),previous);
  assert.equal(s.sync().version,next.version);assert.equal(s.prompt('unrelated'),null);
});
test('invalid topology cannot change the head',t=>{
  const s=new Store(fixture(t).options),v=s.sync();
  v.doc.nodes.push(node('a','root','A',{deps:['b']}),node('b','root','B',{deps:['a']}));
  assert.throws(()=>s.publish(v.doc,v.version),/环/);assert.equal(s.head().version,v.version);
  v.doc.nodes.at(-1).parent='a';assert.throws(()=>validate(v.doc));
});
test('prompt middleware preserves other sections, sees a new published gate without restart',async t=>{
  const f=fixture(t),handlers=new Map(),s=new Store(f.options);apply({on:(k,cb)=>handlers.set(k,cb),effect:cb=>handlers.set('dispose',cb())},f.options);
  t.after(()=>handlers.get('dispose')());
  const assemble=()=>handlers.get('system-prompt/assemble')({}, {agent:{id:f.session}},async()=>({sections:[{name:'original',text:'kept'}]}));
  assert.equal((await assemble()).sections[0].text,'kept');const v=s.current();v.doc.nodes[0].gate='Current gate';s.publish(v.doc,v.version);
  assert.match((await assemble()).sections[1].text,/Current gate/);
});
test('loopback editor accepts same-origin publish and rejects cross-origin or stale edits',async t=>{
  const s=new Store(fixture(t).options),srv=serve(s);await once(srv,'listening');t.after(()=>srv.close());
  const url='http://127.0.0.1:'+srv.address().port,v=await(await fetch(url+'/api/current')).json();
  const send=origin=>fetch(url+'/api/publish',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({base:v.version,doc:v.doc})});
  assert.equal((await send('https://example.org')).status,403);
  assert.equal((await send(url)).status,200);assert.equal((await send(url)).status,409);
});

test('legacy dependencies migrate once and retain their ordering constraint',()=>{
  const legacy={schema:1,nodes:[node('root',null,'Company'),node('dept','root','Team'),
    node('step-review','root','Review',{deps:['dept']})]};
  for(const n of legacy.nodes)delete n.type;
  const doc=validate(legacy);
  assert.deepEqual(doc.nodes.map(n=>n.type),['actor','actor','event']);
  assert.equal(doc.edges[0].kind,'dependency');
  assert.equal(validate(structuredClone(doc)).edges.length,1);
});
test('parallel branches, rejection loops and downstream gates survive publication and hot assembly',async t=>{
  const {createEdge,removeEdge}=await import('../web/graph.js');
  const f=fixture(t),s=new Store(f.options),v=s.sync();
  const staff=v.doc.nodes.find(n=>n.id.startsWith('staff-'));
  const check=node('review',staff.id,'Review',{type:'decision',bot:f.id});
  const edit=node('revise',staff.id,'Revise',{type:'event',bot:f.id});
  v.doc.nodes.push(check,edit);
  const a=createEdge(check.id,edit.id,{label:'Return',condition:'Missing proof',artifact:'Issue list'});
  const b=createEdge(check.id,edit.id,{label:'Escalate',condition:'Needs approval'});
  v.doc.edges.push(a,b,createEdge(edit.id,check.id,{label:'Resubmit'}));
  const version=s.publish(v.doc,v.version);
  for(const txt of [s.prompt(f.session).text,fs.readFileSync(path.join(s.revision(version),'岗位SOP.md'),'utf8')]){
    assert.match(txt,/判定「Review」 → \[Return · 条件：Missing proof · 交付：Issue list\] → 事件「Revise」/);
    assert.match(txt,/Escalate/);assert.match(txt,/Resubmit/);
  }
  removeEdge(v.doc,a.id);s.publish(v.doc,version);
  assert.doesNotMatch(s.prompt(f.session).text,/Missing proof/);
  assert.match(s.prompt(f.session).text,/Escalate/);
  v.doc.edges[0].to='root';assert.throws(()=>validate(v.doc),/同一画布/);
});

test('older roster writer leaving cross-canvas edges restores a valid revision and preserves all handoffs',t=>{
  const f=fixture(t),s=new Store(f.options),v=s.sync(), staff=v.doc.nodes.find(n=>n.id.startsWith('staff-'));
  const other=node('review',staff.parent,'Review',{type:'decision',deps:[staff.id]});v.doc.nodes.push(other);
  const good=s.publish(v.doc,v.version);
  f.state.bots[f.id].sectionId='sec-22222222';f.write();
  const invalid=structuredClone(s.current().doc);invalid.nodes.find(n=>n.id===staff.id).parent='dept-sec-22222222';
  const corrupt='9999999999999-aaaaaaaa',bad=s.revision(corrupt);
  fs.mkdirSync(bad);fs.writeFileSync(path.join(bad,'workflow.json'),JSON.stringify(invalid));fs.writeFileSync(path.join(bad,'SOP.md'),'legacy');
  fs.writeFileSync(path.join(s.dir,'current.json'),JSON.stringify({version:corrupt,source:'roster'}));
  const recovered=s.snapshot();assert.match(recovered.warning,/已恢复最近有效版本/);assert.notEqual(recovered.version,corrupt);
  assert.ok(s.history().includes(good));assert.ok(!s.history().includes(corrupt));
  const edge=recovered.doc.edges.find(e=>e.to==='review'),alias=recovered.doc.nodes.find(n=>n.id===edge.from);
  assert.equal(alias.bot,f.id);assert.equal(alias.parent,other.parent);
  assert.equal(recovered.doc.nodes.find(n=>n.id===staff.id).parent,'dept-sec-22222222');
  assert.equal(s.head().version,recovered.version);assert.equal(s.snapshot(true).warning,'');
});
test('cold restart during roster failure still serves last publication, directory, session SOP and recovery',async t=>{
  const f=fixture(t),previous=new Store(f.options),v=previous.sync();fs.unlinkSync(f.options.source);
  const s=new Store(f.options),srv=serve(s);await once(srv,'listening');t.after(()=>srv.close());
  const base='http://127.0.0.1:'+srv.address().port,res=await fetch(base+'/api/current?refresh=1'),active=await res.json();
  assert.equal(res.status,200);assert.equal(active.version,v.version);assert.equal(active.bots.length,1);assert.match(active.warning,/自动同步暂停/);
  assert.match(s.prompt(f.session).text,/Reviewer/);
  assert.equal((await fetch(base+'/api/sop')).status,200);assert.equal((await (await fetch(base+'/api/version?id='+v.version)).json()).version,v.version);
  f.write();assert.equal(s.snapshot(true).warning,'');fs.writeFileSync(path.join(s.dir,'current.json'),'{');
  assert.equal(s.current().version,v.version);
});
test('export and prompt omit a removed role even when an older writer regenerated it',async t=>{
  const {removeNode}=await import('../web/graph.js');
  const f=fixture(t),s=new Store(f.options),v=s.sync();
  const old=structuredClone(v.doc),staff=v.doc.nodes.find(n=>n.bot===f.id);
  removeNode(v.doc,staff.id);
  const version=s.publish(v.doc,v.version);
  old.excludedRosterNodes=v.doc.excludedRosterNodes;
  fs.writeFileSync(path.join(s.revision(version),'流程方案.json'),JSON.stringify(old));
  fs.writeFileSync(path.join(s.revision(version),'岗位SOP.md'),'Reviewer');
  assert.doesNotMatch(s.markdown(version),/Reviewer/);
  assert.doesNotMatch(s.prompt(f.session).text,/Reviewer/);
  assert.equal(s.sync().version,version);
});
test('consecutive publications still sort in commit order in the same millisecond',t=>{
  const s=new Store(fixture(t).options);
  t.mock.method(Date,'now',()=>1800000000000);
  const a=s.sync(), b=s.publish(a.doc,a.version), c=s.publish(a.doc,b);
  assert.deepEqual(s.history(),[c,b,a.version]);
});
