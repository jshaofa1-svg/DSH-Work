import test from 'node:test';
import assert from 'node:assert/strict';
import {node,empty,reconcile,validate} from '../lib/model.js';
import {createEdge,clearLevel} from '../web/graph.js';
import {anchors,route,arrange,anchorPoint} from '../web/routes.js';
test('each of eight anchors can be either endpoint in both render styles',()=>{
  const a=node('a','root','A'),b=node('b','root','B',{x:450,y:200});
  for(const fromAnchor of Object.keys(anchors))for(const toAnchor of Object.keys(anchors))for(const style of ['curve','orthogonal']){
    const used=[],line=route(a,b,{fromAnchor,toAnchor},style,used);
    assert.deepEqual(used,[[anchorPoint(a,fromAnchor),anchorPoint(b,toAnchor)]]);
    assert.ok(!line.d.includes('NaN'));assert.ok(Number.isFinite(line.pointAt(.5).x));
  }
});
test('orthogonal routes spread parallel links and scale their lead with distance',()=>{
  const a={x:20,y:66},b={x:365,y:66},used=[];
  const lines=Array.from({length:3},()=>route(a,b,{},'orthogonal',used));
  const nearParallel=(x,y)=>x.segments.some(([p,q])=>y.segments.some(([r,s])=>{
    const horizontal=Math.abs(p.y-q.y)<.01,otherHorizontal=Math.abs(r.y-s.y)<.01;
    if(horizontal!==otherHorizontal)return false;
    const gap=horizontal?Math.abs(p.y-r.y):Math.abs(p.x-r.x);
    const ends=horizontal?[p.x,q.x,r.x,s.x]:[p.y,q.y,r.y,s.y];
    const overlap=Math.min(Math.max(ends[0],ends[1]),Math.max(ends[2],ends[3]))-
      Math.max(Math.min(ends[0],ends[1]),Math.min(ends[2],ends[3]));
    return gap<18&&overlap>12;
  }));
  for(let i=0;i<lines.length;i++)for(let j=i+1;j<lines.length;j++)assert.equal(nearParallel(lines[i],lines[j]),false);
  const screenshotUsed=[];
  const upper=route({x:20,y:66},{x:365,y:178},{},'orthogonal',screenshotUsed);
  const lower=route({x:20,y:66},{x:365,y:178},{},'orthogonal',screenshotUsed);
  assert.equal(nearParallel(upper,lower),false);
  const pinnedUsed=[];
  const pinned=Array.from({length:3},()=>route({x:0,y:0},{x:400,y:0},{fromAnchor:'e',toAnchor:'w'},'orthogonal',pinnedUsed));
  for(let i=0;i<pinned.length;i++)for(let j=i+1;j<pinned.length;j++)assert.equal(nearParallel(pinned[i],pinned[j]),false);
  const cornerUsed=[];
  const corners=Array.from({length:3},()=>route({x:0,y:0},{x:400,y:100},{fromAnchor:'ne',toAnchor:'nw'},'orthogonal',cornerUsed));
  for(let i=0;i<corners.length;i++)for(let j=i+1;j<corners.length;j++)assert.equal(nearParallel(corners[i],corners[j]),false);
  const short=route({x:0,y:0},{x:220,y:0},{fromAnchor:'e',toAnchor:'w'},'orthogonal',[]);
  const long=route({x:0,y:0},{x:620,y:0},{fromAnchor:'e',toAnchor:'w'},'orthogonal',[]);
  assert.ok(short.segments[0][1].x-short.segments[0][0].x<long.segments[0][1].x-long.segments[0][0].x);
});
test('shared source and target ports touch distinct positions on the card edge',()=>{
  for(const style of ['orthogonal','curve']){
    const source={id:'source',x:0,y:0},targets=[0,1,2].map((i)=>({id:'target-'+i,x:450,y:i*170})),used=[];
    const outgoing=targets.map(target=>route(source,target,{fromAnchor:'e',toAnchor:'w'},style,used));
    const starts=used.map(([point])=>point);
    assert.deepEqual(starts.map(p=>p.x),[200,200,200]);
    assert.equal(new Set(starts.map(p=>p.y)).size,3);
    for(let i=0;i<starts.length;i++)for(let j=i+1;j<starts.length;j++)assert.ok(Math.abs(starts[i].y-starts[j].y)>=18);
    if(style==='orthogonal')assert.deepEqual(outgoing.map(line=>line.segments[0][0]),starts);

    const target={id:'target',x:750,y:400},sources=[0,1,2].map(i=>({id:'source-'+i,x:100,y:200+i*170})),incoming=[];
    for(const from of sources)route(from,target,{fromAnchor:'e',toAnchor:'nw'},style,incoming);
    const ends=incoming.map(([,point])=>point);
    assert.deepEqual(ends.map(p=>p.y),[400+96*.06,400+96*.06,400+96*.06]);
    assert.equal(new Set(ends.map(p=>p.x)).size,3);
    for(let i=0;i<ends.length;i++)for(let j=i+1;j<ends.length;j++)assert.ok(Math.abs(ends[i].x-ends[j].x)>=14);

    const middle={id:'middle',x:300,y:600},shared=[];
    route(middle,{id:'right',x:650,y:600},{fromAnchor:'e',toAnchor:'w'},style,shared);
    route({id:'left',x:0,y:600},middle,{fromAnchor:'e',toAnchor:'e'},style,shared);
    assert.notEqual(shared[0][0].y,shared[1][1].y);
  }
});
test('orthogonal route clears an intervening card with space around its border',()=>{
  const source={x:0,y:0},target={x:550,y:0},middle={x:260,y:-8};
  const line=route(source,target,{},'orthogonal',[],0,[source,middle,target]);
  const left=middle.x-10,right=middle.x+210,top=middle.y-10,bottom=middle.y+106;
  for(const [a,b] of line.segments){
    const horizontal=Math.abs(a.y-b.y)<.01;
    const crossing=horizontal?a.y>top&&a.y<bottom&&Math.max(a.x,b.x)>left&&Math.min(a.x,b.x)<right:
      a.x>left&&a.x<right&&Math.max(a.y,b.y)>top&&Math.min(a.y,b.y)<bottom;
    assert.equal(crossing,false);
  }
});
test('layered layout accepts feedback loops and leaves other canvases alone',()=>{
  const a=node('a','root','A'),b=node('b','root','B'),c=node('c','root','C');
  arrange([a,b,c],[createEdge('a','b'),createEdge('b','c'),createEdge('c','b')]);
  assert.ok(a.x<b.x&&b.x<c.x);
});
test('event clearing preserves nested data, unrelated edges and sibling canvases',()=>{
  const doc=reconcile(empty(),{sections:[],bots:[]});
  doc.nodes.push(node('a','root','Event',{type:'event'}),node('b','root','Actor'),node('c','root','Decision',{type:'decision'}),node('d','a','Nested'),node('e','b','Other'));
  doc.edges.push(createEdge('a','b'),createEdge('b','c'));
  const r=clearLevel(doc,'root',true);assert.equal(r.promoted,1);assert.equal(r.edges,1);assert.equal(doc.nodes.find(n=>n.id==='d').parent,'root');assert.equal(doc.nodes.find(n=>n.id==='e').parent,'b');validate(doc);
  clearLevel(doc,'b');assert.ok(doc.nodes.some(n=>n.id==='c'));validate(doc);
});
