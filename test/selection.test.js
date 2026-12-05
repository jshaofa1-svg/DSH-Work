import test from 'node:test';
import assert from 'node:assert/strict';
import {node} from '../lib/model.js';
import {insideBox,alignNodes} from '../web/selection.js';

test('box selection includes intersected cards and protects virtual boundaries',()=>{
  const cards=[node('a','root','甲',{x:0,y:0}),node('b','root','乙',{x:230,y:0}),node('port','root','入口',{x:40,y:20,type:'boundary'})];
  assert.deepEqual(insideBox(cards,{x1:-5,y1:-5,x2:210,y2:100}),['a']);
  assert.deepEqual(insideBox(cards,{x1:450,y1:100,x2:225,y2:0}),['b']);
});

test('batch align and distribution maintain safe card spacing',()=>{
  for(const operation of ['left','top','horizontal','vertical']){
    const cards=[node('a','root','甲',{x:0,y:0}),node('b','root','乙',{x:20,y:10}),node('c','root','丙',{x:40,y:20})];
    assert.equal(alignNodes(cards,new Set(['a','b','c']),operation),3);
    for(const a of cards)for(const b of cards)if(a!==b)
      assert.ok(a.x+224<=b.x||b.x+224<=a.x||a.y+120<=b.y||b.y+120<=a.y,`${operation}: ${a.id}/${b.id}`);
    if(operation==='left')assert.equal(new Set(cards.map(n=>n.x)).size,1);
    if(operation==='top')assert.equal(new Set(cards.map(n=>n.y)).size,1);
  }
});
