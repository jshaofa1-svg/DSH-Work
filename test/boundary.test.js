import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {node,sop} from '../lib/model.js';
import {Store} from '../lib/store.js';
import {normalize,syncBoundaries,connectBoundaries,boundaryId,removeEdge,clearLevel} from '../web/graph.js';

const edge=(id,from,to,label)=>({id,from,to,kind:'transition',label,condition:'',artifact:''});
function fixture(){
  return normalize({schema:1,nodes:[
    node('root',null,'总流程'),node('up','root','上游'),node('staff','root','岗位'),node('down','root','下游'),
    node('first','staff','接单',{type:'event'}),node('middle','staff','执行',{type:'decision'}),node('last','staff','交付',{type:'event'}),
    node('deep','middle','内部核验',{type:'event'})],edges:[
    edge('edge-enter','up','staff','派入'),edge('edge-leave','staff','down','交回'),
    edge('edge-step-one','first','middle','初审'),edge('edge-step-two','middle','last','通过')]});
}
test('parent edges map to stable child interfaces and nested handoffs persist',()=>{
  const doc=fixture(),entry=boundaryId('in','edge-enter'),exit=boundaryId('out','edge-leave');
  assert.equal(doc.nodes.find(n=>n.id===entry).parent,'staff');
  assert.match(doc.nodes.find(n=>n.id===entry).name,/来自上级：上游 · \[派入\]/);
  assert.match(doc.nodes.find(n=>n.id===exit).name,/返回上级：下游 · \[交回\]/);
  const added=connectBoundaries(doc);
  assert.ok(added>=4);
  assert.ok(doc.edges.some(e=>e.from===entry&&e.to==='first'));
  assert.ok(doc.edges.some(e=>e.from==='last'&&e.to===exit));
  assert.ok(doc.edges.some(e=>e.from===boundaryId('in','edge-step-one')&&e.to==='deep'));
  assert.ok(doc.edges.some(e=>e.from==='deep'&&e.to===boundaryId('out','edge-step-two')));
  assert.equal(connectBoundaries(doc),0);
  assert.deepEqual(normalize(structuredClone(doc)),doc);
  assert.match(sop(doc),/上游跨层接入：上游 \[派入\]/);
  assert.match(sop(doc),/交回上级：下游 \[交回\]/);
});
test('new handoffs propagate into the next nested canvas in one operation',()=>{
  const doc=fixture();
  doc.nodes.push(node('nested-first','first','接单核验',{type:'event'}));
  const added=connectBoundaries(doc);
  assert.ok(added>4);
  const newParentEdge=doc.edges.find(e=>e.from===boundaryId('in','edge-enter')&&e.to==='first');
  assert.ok(newParentEdge);
  assert.ok(doc.edges.some(e=>e.from===boundaryId('in',newParentEdge.id)&&e.to==='nested-first'));
  assert.equal(connectBoundaries(doc),0);
  normalize(doc);
});
test('parent changes synchronize interfaces and clearing protects them',()=>{
  const doc=fixture();connectBoundaries(doc);
  const entry=boundaryId('in','edge-enter'),link=doc.edges.find(e=>e.from===entry);
  doc.edges.find(e=>e.id==='edge-enter').label='重新派入';syncBoundaries(doc);
  assert.match(doc.nodes.find(n=>n.id===entry).name,/重新派入/);
  assert.ok(doc.edges.some(e=>e.id===link.id));
  removeEdge(doc,'edge-enter');syncBoundaries(doc);
  assert.ok(!doc.nodes.some(n=>n.id===entry));
  assert.ok(!doc.edges.some(e=>e.id===link.id));
  doc.edges.push(edge('edge-new-enter','up','staff','再次派入'));syncBoundaries(doc);
  assert.match(doc.nodes.find(n=>n.id===boundaryId('in','edge-new-enter')).name,/再次派入/);
  const before=doc.nodes.filter(n=>n.parent==='staff'&&n.type==='boundary').length;
  clearLevel(doc,'staff');syncBoundaries(doc);
  assert.equal(doc.nodes.filter(n=>n.parent==='staff'&&n.type==='boundary').length,before);
  assert.ok(!doc.nodes.some(n=>n.id==='first'));
  normalize(doc);
});
test('clearing events keeps parent ports and removes ports owned by deleted events',()=>{
  const doc=fixture();connectBoundaries(doc);
  const entry=boundaryId('in','edge-enter');
  clearLevel(doc,'staff',true);syncBoundaries(doc);
  assert.ok(doc.nodes.some(n=>n.id===entry));
  assert.ok(!doc.nodes.some(n=>n.id===boundaryId('out','edge-step-one')));
  normalize(doc);
});
test('cross-level handoffs survive a saved revision',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-boundary-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const store=new Store({dir,source:path.join(dir,'unused-state.json')});
  const doc=fixture();connectBoundaries(doc);
  const version=store.save(doc,null);
  const saved=store.loadVersion(version).doc;
  assert.ok(saved.edges.some(e=>e.from===boundaryId('in','edge-enter')&&e.to==='first'));
  assert.ok(saved.edges.some(e=>e.from==='deep'&&e.to===boundaryId('out','edge-step-two')));
  assert.match(store.markdown(version),/上下层级流转/);
});
