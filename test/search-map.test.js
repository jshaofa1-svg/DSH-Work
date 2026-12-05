import test from 'node:test';
import assert from 'node:assert/strict';
import {node} from '../lib/model.js';
import {searchWorkflow} from '../web/search.js';
import {minimapLayout} from '../web/minimap.js';

test('cross-layer search finds names, Bot, gates and edge events',()=>{
  const doc={nodes:[node('root',null,'总流程'),node('team','root','部门'),node('staff','team','员工',{bot:'bot-1'}),
    node('step','staff','验收',{gate:'先核对输入物'})],edges:[{id:'e1',from:'staff',to:'step',label:'提交报告',condition:'通过',artifact:''}]};
  const bots=[{id:'bot-1',name:'秘书'}];
  assert.equal(searchWorkflow(doc,bots,'秘书')[0].nodeId,'staff');
  assert.equal(searchWorkflow(doc,bots,'输入物')[0].layerId,'staff');
  assert.equal(searchWorkflow(doc,bots,'提交报告')[0].edgeId,'e1');
  assert.match(searchWorkflow(doc,bots,'验收')[0].path,/部门 › 员工 › 验收/);
});

test('minimap maps viewport and click point back into world coordinates',()=>{
  const nodes=[node('a','root','甲',{x:-300,y:-100}),node('b','root','乙',{x:400,y:200})];
  const map=minimapLayout(nodes,{x:20,y:40,scale:1},{width:800,height:600});
  assert.equal(map.nodes.length,2);
  const center=map.worldAt(map.viewport.x+map.viewport.width/2,map.viewport.y+map.viewport.height/2);
  assert.ok(Math.abs(center.x-380)<.001);
  assert.ok(Math.abs(center.y-260)<.001);
});
