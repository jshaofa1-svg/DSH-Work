import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {Store} from '../lib/store.js';

test('roster status projection returns aggregate activity without private text',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-work-status-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bot='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',peer='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const state={mainBotIds:[bot],sections:[],bots:{[bot]:{id:bot,name:'员工',instructions:'PRIVATE_HANDWRITTEN_DO_NOT_RETURN',apiKey:'PRIVATE_KEY_DO_NOT_RETURN'},[peer]:{id:peer,name:'同事'}},rooms:{},
    works:{'cccccccc-cccc-cccc-cccc-cccccccccccc':{from:peer,to:bot,at:1730000000000,open:['dddddddd-dddd-dddd-dddd-dddddddddddd']}},
    exchanges:[{from:bot,to:peer,time:1730000005000,text:'PRIVATE_MESSAGE_DO_NOT_RETURN'}],questions:{[bot]:{askedAt:1730000006000}},secretRequests:{}};
  const file=path.join(dir,'state.json');fs.writeFileSync(file,JSON.stringify(state));
  const raw=execFileSync('python3',[fileURLToPath(new URL('../lib/roster.py',import.meta.url)),file],{encoding:'utf8'});
  const projected=JSON.parse(raw),status=projected.bots.find(b=>b.id===bot).status;
  assert.deepEqual(status,{activeAt:1730000005000,openWorks:1,needsReview:true});
  assert.ok(!raw.includes('PRIVATE_'));
});

test('unavailable live roster hides previously cached status badges',t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-work-offline-status-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const bot='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',source=path.join(dir,'state.json');
  fs.writeFileSync(source,JSON.stringify({mainBotIds:[bot],sections:[],bots:{[bot]:{id:bot,name:'员工'}},rooms:{},works:{},exchanges:[],questions:{},secretRequests:{}}));
  const store=new Store({dir:path.join(dir,'versions-home'),source});
  assert.ok(store.snapshot().bots[0].status);
  fs.rmSync(source);
  const fallback=store.snapshot(true);
  assert.ok(fallback.warning.includes('自动同步暂停'));
  assert.ok(!Object.hasOwn(fallback.bots[0],'status'));
});
