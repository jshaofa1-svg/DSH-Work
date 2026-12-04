import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {commitProfiles,hasPendingProfiles,readProfile,recoverProfiles} from '../lib/profiles.js';
import {begin,end} from '../lib/profiles-plan.js';
import {inspectBytes} from '../lib/profiles-json.js';

// The old byte-preserving writer is exercised only against temporary fixtures.
process.env.DSH_WORK_TEST_LEGACY_WRITER='1';
const bot='session-12345678';
const staffId='staff-'+createHash('sha256').update(bot).digest('hex').slice(0,24);
const version='1234-1234abcd';
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-profile-test-')),source=path.join(dir,'state.json');
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  // Mantain an opaque span with formatting and escapes a parse/stringify would lose.
  const opaque='"unselected" : {  "private" : "opaque\\u0061", "decimal": 1.2300, "nested": [true,null] }';
  const state={version:1,revision:7,computer:{enabled:true},capabilities:{items:{'search-archive':{kind:'mcp',headers:{unknown:'opaque'}},'draft-skill':{kind:'skill',content:'opaque'}}},
    bots:{[bot]:{id:bot,role:'Proofreader',instructions:'Handwritten.\n',capabilities:['draft-skill'],permission:'review',computer:{level:'view'}}}};
  const original=JSON.stringify(state).replace(/}$/,','+opaque+'}');
  fs.writeFileSync(source,original);
  const previous={nodes:[{id:'root',parent:null,name:'Workflow',gate:'Root gate'},
    {id:'dept-sec-12345678',parent:'root',name:'Editorial'},
    {id:staffId,parent:'dept-sec-12345678',bot,name:'Reviewer'},
    {id:'verify',parent:staffId,name:'Verify',gate:'Evidence'},
    {id:'deliver',parent:staffId,name:'Deliver'}],
    edges:[{from:'verify',to:'deliver',label:'Approve',condition:'Pass',artifact:'Report'}]};
  const doc=structuredClone(previous);
  const registry=()=>JSON.parse(fs.readFileSync(source,'utf8'));
  const opts={dir,source,doc,previous,version,base:null};
  return {dir,source,staff:doc.nodes[2],doc,original,opaque,previous,registry,opts};
}
test('on-demand projection returns only selected native attributes and capability labels',t=>{
  const f=fixture(t), view=readProfile(f.source,f.staff);
  assert.equal(view.instructions,'Handwritten.\n');assert.equal(view.role,'Proofreader');
  assert.equal(view.permission,'review');assert.equal(view.computerEnabled,true);assert.equal(view.computerLevel,'view');
  assert.deepEqual(view.attached,['draft-skill']);assert.deepEqual(view.catalog.map(i=>i.kind),['mcp','skill']);
  assert.ok(!JSON.stringify(view).includes('opaque'));assert.equal(fs.readFileSync(f.source,'utf8'),f.original);
  assert.deepEqual(readProfile(f.source,f.doc.nodes[1]),{kind:'department'});
  assert.throws(()=>readProfile(f.source,{...f.staff,id:'staff-fake'}));
});
test('publish preserves native bytes and handwritten text, projects gates and saves an exact private backup',t=>{
  const f=fixture(t), native=readProfile(f.source,f.staff);
  f.staff.profile={description:'Reviews briefs',prompt:'Check spelling',role:'Reviewer',attachment:{names:['search-archive'],expect:native.capabilityBase}};
  f.doc.nodes[1].profile={description:'Editorial service',prompt:'Check sources'};
  let activations=0;
  commitProfiles(f.opts,()=>activations++);
  const text=fs.readFileSync(f.source,'utf8'),row=f.registry().bots[bot];
  assert.ok(text.includes(f.opaque));assert.equal(row.role,'Proofreader');assert.deepEqual(row.capabilities,['search-archive']);
  assert.ok(row.instructions.startsWith('Handwritten.\n'+begin));assert.ok(row.instructions.endsWith(end));
  for(const entry of ['Editorial service','Check sources','Reviews briefs','Root gate','Evidence','Pass','Report']) assert.ok(row.instructions.includes(entry));
  assert.equal(f.registry().revision,8);assert.ok(!hasPendingProfiles(f.dir));
  const backups=fs.readdirSync(path.join(f.dir,'native-backups'));assert.equal(backups.length,1);
  const backup=path.join(f.dir,'native-backups',backups[0]);
  assert.match(backups[0],/^\d+-/);assert.equal(fs.statSync(backup).mode&0o777,0o600);assert.equal(fs.readFileSync(backup,'utf8'),f.original);
  commitProfiles(f.opts,()=>activations++);assert.equal(activations,2);assert.equal(fs.readFileSync(f.source,'utf8'),text);
  const updated=structuredClone(f.doc);
  updated.nodes[2].profile.prompt='A second instruction';
  const state=f.registry();state.bots[bot].instructions='Before.\n'+row.instructions+'\nAfter.';
  fs.writeFileSync(f.source,JSON.stringify(state));
  commitProfiles({...f.opts,previous:f.doc,doc:updated},()=>{});
  const result=f.registry().bots[bot].instructions;
  assert.ok(result.startsWith('Before.\nHandwritten.\n'));assert.ok(result.endsWith('\nAfter.'));
  assert.ok(result.includes('A second instruction'));assert.ok(!result.includes('Check spelling'));
});
test('inactive legacy workflow needs no native IO; draft authorization does not imply a native grant',t=>{
  const f=fixture(t);fs.unlinkSync(f.source);
  commitProfiles(f.opts,()=>{});
  f.staff.profile={permission:'admin'};
  assert.throws(()=>commitProfiles(f.opts,()=>{}),/字段/);
});
test('active host lock or concurrent native attachment edit stops without changing version or state',t=>{
  const f=fixture(t);f.staff.profile={description:'Brief'};
  const lock=path.join(f.dir,'state.lock');fs.writeFileSync(lock,'Existing lock');
  assert.throws(()=>commitProfiles(f.opts,()=>assert.fail()),/其他进程/);
  assert.equal(fs.readFileSync(lock,'utf8'),'Existing lock');assert.equal(fs.readFileSync(f.source,'utf8'),f.original);
  fs.unlinkSync(lock);
  const base=readProfile(f.source,f.staff).capabilityBase;
  const state=f.registry();state.bots[bot].capabilities=[];fs.writeFileSync(f.source,JSON.stringify(state));
  f.staff.profile.attachment={names:['search-archive'],expect:base};
  assert.throws(()=>commitProfiles(f.opts,()=>assert.fail()),/CONFLICT/);
  f.staff.profile.attachment={names:['unknown'],expect:readProfile(f.source,f.staff).capabilityBase};
  assert.throws(()=>commitProfiles(f.opts,()=>assert.fail()),/能力目录/);
  assert.deepEqual(f.registry().bots[bot].capabilities,[]);
});
test('partial commit is recovered after activation failure, also after unrelated host writes',t=>{
  const f=fixture(t);f.staff.profile={prompt:'Review output'};
  assert.throws(()=>commitProfiles(f.opts,()=>{throw Error('simulated activation failure');}),/simulated/);
  assert.ok(hasPendingProfiles(f.dir));
  const state=f.registry();state.revision+=1;state.unrelated=true;fs.writeFileSync(f.source,JSON.stringify(state));
  let recovered;
  recoverProfiles(f.opts,id=>{recovered=id;},()=>assert.fail());
  assert.equal(recovered,version);assert.ok(!hasPendingProfiles(f.dir));assert.equal(f.registry().revision,9);
});
test('recovery discards a prepared revision if native rename never took effect',t=>{
  const f=fixture(t);f.staff.profile={prompt:'Review output'};
  assert.throws(()=>commitProfiles(f.opts,()=>{throw Error('simulate');}),/simulate/);
  fs.writeFileSync(f.source,f.original);
  let discarded;
  recoverProfiles(f.opts,()=>assert.fail(),id=>{discarded=id;});
  assert.equal(discarded,version);assert.equal(fs.readFileSync(f.source,'utf8'),f.original);
});
test('native conflict after failure stays pending for review',t=>{
  const f=fixture(t);f.staff.profile={prompt:'Review output'};
  assert.throws(()=>commitProfiles(f.opts,()=>{throw Error('simulate');}),/simulate/);
  const state=f.registry();state.bots[bot].instructions='New external content';fs.writeFileSync(f.source,JSON.stringify(state));
  assert.throws(()=>recoverProfiles(f.opts,()=>assert.fail(),()=>assert.fail()),/再次变化/);
  assert.ok(hasPendingProfiles(f.dir));
});
test('damaged blocks and malformed JSON in skipped fields fail closed',t=>{
  const f=fixture(t);f.staff.profile={prompt:'Review output'};
  const state=f.registry();state.bots[bot].instructions='Before'+begin+'Dangling';
  fs.writeFileSync(f.source,JSON.stringify(state));assert.throws(()=>commitProfiles(f.opts,()=>assert.fail()),/标记不完整/);
  for(const bad of ['"ignore":[0,]','"ignore":{"k":"\\x"}','"ignore":01','"ignore":tru','"bots":{}']) {
    assert.throws(()=>inspectBytes(Buffer.from('{"bots":{},'+bad+'}'),new Set()));
  }
  assert.throws(()=>inspectBytes(Buffer.from('{"bots":{}} trailing'),new Set()));
});
