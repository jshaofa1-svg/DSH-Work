import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Store} from '../lib/store.js';

test('a bot-scoped publication reaches its bot while preserving the company plan for peers',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-scope-'));
  const source=path.join(root,'state.json');
  const bots=['11111111-1111-4111-8111-111111111111','22222222-2222-4222-8222-222222222222'];
  const section='33333333-3333-4333-8333-333333333333';
  fs.writeFileSync(source,JSON.stringify({version:1,sections:[{id:section,name:'Example'}],bots:Object.fromEntries(bots.map((id,i)=>[id,{id,name:'Bot '+i,sectionId:section,sessionId:id,segments:[]}])) ,rooms:{}}));
  const store=new Store({dir:path.join(root,'work'),source});
  const base=store.sync();
  const scoped=structuredClone(base.doc);
  scoped.scope={type:'bot',targetIds:[bots[0]]};
  scoped.nodes.find(n=>n.id==='root').gate='SCOPED_GATE';
  const version=store.publish(scoped,base.version);
  assert.equal(store.head().assignments['bot:'+bots[0]],version);
  assert.match(store.prompt(bots[0]).text,/SCOPED_GATE/);
  assert.doesNotMatch(store.prompt(bots[1]).text,/SCOPED_GATE/);
  assert.throws(()=>store.deleteVersion(base.version),/仍在应用/);
  const replacement=structuredClone(scoped);
  replacement.nodes.find(n=>n.id==='root').gate='SECOND_SCOPED_GATE';
  const newer=store.publish(replacement,version);
  assert.equal(store.deleteUnusedHistory().deleted,1);
  assert.equal(fs.existsSync(store.revision(version)),false);
  assert.equal(fs.existsSync(store.revision(base.version)),true);
  assert.equal(fs.existsSync(store.revision(newer)),true);
});

test('room plan takes precedence over bot, section and company plans for its session',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dsh-room-scope-'));
  const source=path.join(root,'state.json');
  const bot='11111111-1111-4111-8111-111111111111';
  const section='33333333-3333-4333-8333-333333333333';
  const room='44444444-4444-4444-8444-444444444444';
  const roomSession='55555555-5555-4555-8555-555555555555';
  fs.writeFileSync(source,JSON.stringify({version:1,sections:[{id:section,name:'Example'}],bots:{[bot]:{id:bot,name:'Bot',sectionId:section,sessionId:bot,segments:[]}},rooms:{[room]:{sessions:{[bot]:roomSession},segments:{}}}}));
  const store=new Store({dir:path.join(root,'work'),source});
  let base=store.sync();
  for(const [type,target,gate] of [['section',section,'SECTION_GATE'],['bot',bot,'BOT_GATE'],['room',room,'ROOM_GATE']]){
    const doc=structuredClone(base.doc);
    doc.scope={type,targetIds:[target]};doc.nodes.find(n=>n.id==='root').gate=gate;
    base={version:store.publish(doc,base.version),doc};
  }
  assert.match(store.prompt(bot).text,/BOT_GATE/);
  assert.match(store.prompt(roomSession).text,/ROOM_GATE/);
  assert.equal(store.roster().rooms[0].id,room);
});
