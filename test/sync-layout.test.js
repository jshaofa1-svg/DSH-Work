import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {node,reconcile} from '../lib/model.js';
import {normalize,boundaryId} from '../web/graph.js';
import {arrange} from '../web/routes.js';

const staffId=id=>'staff-'+createHash('sha256').update(id).digest('hex').slice(0,24);
const edge=(id,from,to)=>({id,from,to,kind:'transition',label:'交接',condition:'',artifact:''});

test('roster transfer prunes orphaned child boundary links and remains synchronized',()=>{
  const bot='bot-transfer',staff=staffId(bot);
  const doc=normalize({schema:1,nodes:[node('root',null,'总流程'),node('dept-old','root','旧部门'),
    node('peer','dept-old','上游'),node(staff,'dept-old','员工',{bot}),node('step',''+staff,'执行',{type:'event'})],
    edges:[edge('parent-edge','peer',staff)]});
  doc.edges.push(edge('child-link',boundaryId('in','parent-edge'),'step'));
  const next=reconcile(doc,{sections:[],rooms:[],bots:[{id:bot,name:'员工',section:null,primary:true}]});
  assert.equal(next.nodes.find(n=>n.id===staff).parent,'root');
  assert.ok(next.nodes.some(n=>n.id==='handoff-'+staff+'-dept-old'));
  assert.ok(!next.edges.some(e=>e.id==='child-link'));
  assert.equal(next.edges.filter(e=>next.nodes.find(n=>n.id===e.from)?.parent!==next.nodes.find(n=>n.id===e.to)?.parent).length,0);
  assert.deepEqual(reconcile(next,{sections:[],rooms:[],bots:[{id:bot,name:'员工',section:null,primary:true}]}),next);
});

test('duplicate roster actor keeps its connected content and moves off an occupied card',()=>{
  const bot='main-bot',staff=staffId(bot);
  const doc=normalize({schema:1,nodes:[node('root',null,'总流程'),node('peer','root','上游'),
    node('report','root','验收',{x:268,y:544}),node(staff,'root','秘书',{bot,x:268,y:544}),
    node('manual','root','秘书',{bot,x:-333,y:-143}),node('task','manual','手工步骤',{type:'event'})],
    edges:[edge('peer-manual','peer','manual'),edge('manual-staff','manual',staff)]});
  const next=reconcile(doc,{sections:[],rooms:[],bots:[{id:bot,name:'秘书',section:null,primary:true}]});
  assert.equal(next.nodes.filter(n=>n.type==='actor'&&n.bot===bot&&n.parent==='root').length,1);
  assert.equal(next.nodes.find(n=>n.id==='task').parent,staff);
  assert.equal(next.edges.find(e=>e.id==='peer-manual').to,staff);
  assert.ok(!next.edges.some(e=>e.id==='manual-staff'));
  assert.deepEqual([next.nodes.find(n=>n.id===staff).x,next.nodes.find(n=>n.id===staff).y],[-333,-143]);
});

test('automatic layout leaves at least 24 pixels around cards and fixed interfaces',()=>{
  const cards=[node('a','root','甲',{x:0,y:0}),node('b','root','乙',{x:0,y:0}),node('c','root','丙',{x:0,y:0})];
  const fixed=[node('port','root','接口',{x:32,y:32,type:'boundary'})];
  arrange(cards,[edge('ab','a','b'),edge('bc','b','c')],fixed);
  for(const a of cards)for(const b of [...cards,...fixed])if(a!==b){
    const separated=a.x+224<=b.x||b.x+224<=a.x||a.y+120<=b.y||b.y+120<=a.y;
    assert.ok(separated,`${a.id} overlaps ${b.id}`);
  }
});
