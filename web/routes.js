export const anchors = {
  n:[.5,0,0,-1],ne:[.89,.06,1,-1],e:[1,.5,1,0],se:[.89,.94,1,1],
  s:[.5,1,0,1],sw:[.11,.94,-1,1],w:[0,.5,-1,0],nw:[.11,.06,-1,-1]
};
export const anchorPoint=(n,k)=>({x:n.x+anchors[k][0]*200,y:n.y+anchors[k][1]*96});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const mix=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t});
const xy=p=>p.x+' '+p.y;
const side=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const crosses=(a,b,c,d)=>side(a,b,c)*side(a,b,d)<0&&side(c,d,a)*side(c,d,b)<0;
const routedSegments=new WeakMap();
const portSlots=new WeakMap();
const portKey=(node,anchor)=>`${node.id??`${node.x},${node.y}`}:${anchor}`;
function spreadPoint(node,anchor,slot){
  const point=anchorPoint(node,anchor);
  if(!slot)return point;
  const offset=(slot%2?1:-1)*Math.ceil(slot/2)*20;
  // A shared port keeps its direction, while each line touches a separate
  // position on that side of the card. Corner ports exit at the top/bottom.
  if(anchors[anchor][3])point.x=Math.max(node.x+8,Math.min(node.x+192,point.x+offset));
  else point.y=Math.max(node.y+6,Math.min(node.y+90,point.y+offset));
  return point;
}
const segments=points=>points.slice(1).map((end,i)=>[points[i],end]).filter(([a,b])=>distance(a,b)>1);
function collisionScore(candidate,previous){
  let score=0;
  for(const [a,b] of candidate)for(const [c,d] of previous){
    const horizontal=Math.abs(a.y-b.y)<.01,otherHorizontal=Math.abs(c.y-d.y)<.01;
    if(horizontal===otherHorizontal){
      const gap=horizontal?Math.abs(a.y-c.y):Math.abs(a.x-c.x);
      const range=horizontal?[a.x,b.x,c.x,d.x]:[a.y,b.y,c.y,d.y];
      const overlap=Math.min(Math.max(range[0],range[1]),Math.max(range[2],range[3]))-
        Math.max(Math.min(range[0],range[1]),Math.min(range[2],range[3]));
      if(gap<18&&overlap>12)score+=(18-gap)*Math.min(overlap,100);
    }else if(crosses(a,b,c,d))score+=120;
  }
  return score;
}
function obstacleScore(candidate,nodes,source,target){
  let score=0;
  for(const node of nodes){
    const endpoint=node===source||node===target,allowance=endpoint?12:0;
    const x1=node.x+(endpoint?3:-10),x2=node.x+(endpoint?197:210);
    const y1=node.y+(endpoint?3:-10),y2=node.y+(endpoint?93:106);
    for(const [a,b] of candidate){
      const horizontal=Math.abs(a.y-b.y)<.01;
      const inside=horizontal?(a.y>y1&&a.y<y2?
        Math.max(0,Math.min(Math.max(a.x,b.x),x2)-Math.max(Math.min(a.x,b.x),x1)):0):
        (a.x>x1&&a.x<x2?Math.max(0,Math.min(Math.max(a.y,b.y),y2)-Math.max(Math.min(a.y,b.y),y1)):0);
      if(inside>allowance)score+=(inside-allowance)*1000;
    }
  }
  return score;
}
function portCongestion(point,previous){
  let score=0;
  for(const [a,b] of previous){
    const horizontal=Math.abs(a.y-b.y)<.01;
    const gap=horizontal?Math.abs(point.y-a.y):Math.abs(point.x-a.x);
    const along=horizontal?point.x:point.y,lo=horizontal?Math.min(a.x,b.x):Math.min(a.y,b.y),hi=horizontal?Math.max(a.x,b.x):Math.max(a.y,b.y);
    if(gap<18&&along>=lo-28&&along<=hi+28)score+=500;
  }
  return score;
}
function choices(a,b,from,to,used){
  const options=[];
  for(const i of from?[from]:Object.keys(anchors))for(const j of to?[to]:Object.keys(anchors)){
    const p=anchorPoint(a,i),q=anchorPoint(b,j),dx=q.x-p.x,dy=q.y-p.y;
    const backwards=(anchors[i][2]*dx+anchors[i][3]*dy<0?120:0)+(anchors[j][2]*dx+anchors[j][3]*dy>0?120:0);
    const cost=distance(p,q)+backwards+used.reduce((n,[x,y])=>n+(crosses(p,q,x,y)?45:0)+
      (distance(p,x)<1||distance(p,y)<1?600:0)+(distance(q,y)<1||distance(q,x)<1?600:0),0);
    options.push({i,j,p,q,cost});
  }
  return options.sort((x,y)=>x.cost-y.cost);
}
function renderPath(raw){
  const points=raw.filter((v,i,arr)=>!i||distance(v,arr[i-1])>.001),p=points[0],q=points.at(-1);
  let d='M '+xy(p),length=0;
  for(let i=1;i<points.length;i++){
    const prev=points[i-1],v=points[i],next=points[i+1];length+=distance(prev,v);
    if(!next){d+=' L '+xy(v);break}
    const radius=Math.min(9,distance(prev,v)/2,distance(next,v)/2);
    d+=' L '+xy(mix(v,prev,radius/distance(prev,v)))+' Q '+xy(v)+' '+xy(mix(v,next,radius/distance(next,v)));
  }
  return {d,length,segments:segments(points),pointAt(t){let remaining=length*t;for(let i=1;i<points.length;i++){const len=distance(points[i-1],points[i]);if(remaining<=len)return mix(points[i-1],points[i],remaining/len);remaining-=len}return q}};
}
function portStub(point,key,inset,fan){
  // Corner ports sit just inside the card. Exit through its nearer top/bottom edge.
  const end=anchors[key][3]!==0?{x:point.x,y:point.y+anchors[key][3]*inset}:{x:point.x+anchors[key][2]*inset,y:point.y};
  if(!fan)return {end,points:[point,end]};
  if(anchors[key][2]&&anchors[key][3]){
    const boundary={x:point.x,y:point.y+anchors[key][3]*5.76};
    const slide={x:point.x+fan,y:boundary.y},far={x:slide.x,y:end.y};
    return {end:far,points:[point,boundary,slide,far]};
  }
  const slide=anchors[key][3]!==0?{x:point.x+fan,y:point.y}:{x:point.x,y:point.y+fan};
  const far=anchors[key][3]!==0?{x:slide.x,y:end.y}:{x:end.x,y:slide.y};
  return {end:far,points:[point,slide,far]};
}
function orthogonal(p,q,k,l,lane,fanFrom=0,fanTo=0){
  const inset=Math.max(14,Math.min(44,distance(p,q)*.18)),vertical=anchors[k][3]!==0;
  const start=portStub(p,k,inset,fanFrom),finish=portStub(q,l,inset,fanTo),a=start.end,b=finish.end;
  const mid=(vertical?(a.y+b.y):(a.x+b.x))/2+lane;
  return renderPath([...start.points,...(vertical?[{x:a.x,y:mid},{x:b.x,y:mid}]:[{x:mid,y:a.y},{x:mid,y:b.y}]),...finish.points.slice().reverse()]);
}
function detour(p,q,k,l,fanFrom,fanTo,nodes,previous,source,target){
  const inset=Math.max(14,Math.min(44,distance(p,q)*.18));
  const start=portStub(p,k,inset,fanFrom),finish=portStub(q,l,inset,fanTo),a=start.end,b=finish.end;
  const nearby=nodes.filter(n=>n.x<Math.max(a.x,b.x)+320&&n.x+200>Math.min(a.x,b.x)-320&&n.y<Math.max(a.y,b.y)+320&&n.y+96>Math.min(a.y,b.y)-320);
  const rects=nearby.map(n=>({left:n.x-8,right:n.x+208,top:n.y-8,bottom:n.y+104}));
  const xs=[a.x,b.x],ys=[a.y,b.y];
  for(const r of rects){xs.push(r.left-8,r.right+8);ys.push(r.top-8,r.bottom+8)}
  const centerX=(a.x+b.x)/2,centerY=(a.y+b.y)/2;
  const priorX=[],priorY=[];
  for(const [u,v] of previous){
    if(Math.abs(u.x-v.x)<.01&&u.x>Math.min(a.x,b.x)-160&&u.x<Math.max(a.x,b.x)+160&&Math.max(u.y,v.y)>Math.min(a.y,b.y)-160&&Math.min(u.y,v.y)<Math.max(a.y,b.y)+160)priorX.push(u.x);
    if(Math.abs(u.y-v.y)<.01&&u.y>Math.min(a.y,b.y)-160&&u.y<Math.max(a.y,b.y)+160&&Math.max(u.x,v.x)>Math.min(a.x,b.x)-160&&Math.min(u.x,v.x)<Math.max(a.x,b.x)+160)priorY.push(u.y);
  }
  for(const x of [...new Set(priorX)].sort((u,v)=>Math.abs(u-centerX)-Math.abs(v-centerX)).slice(0,12))xs.push(x-22,x+22);
  for(const y of [...new Set(priorY)].sort((u,v)=>Math.abs(u-centerY)-Math.abs(v-centerY)).slice(0,12))ys.push(y-22,y+22);
  xs.push(Math.min(...xs)-44,Math.max(...xs)+44);ys.push(Math.min(...ys)-44,Math.max(...ys)+44);
  const unique=values=>[...new Set(values)].sort((u,v)=>u-v),xx=unique(xs),yy=unique(ys);
  const width=xx.length,height=yy.length,sx=xx.indexOf(a.x),sy=yy.indexOf(a.y),tx=xx.indexOf(b.x),ty=yy.indexOf(b.y);
  const blocked=(u,v)=>rects.some(r=>{
    if(u.x===v.x)return u.x>r.left&&u.x<r.right&&Math.max(u.y,v.y)>r.top&&Math.min(u.y,v.y)<r.bottom;
    return u.y>r.top&&u.y<r.bottom&&Math.max(u.x,v.x)>r.left&&Math.min(u.x,v.x)<r.right;
  });
  const heap=[];
  const push=value=>{let i=heap.length;heap.push(value);while(i){const parent=(i-1)>>1;if(heap[parent].f<=value.f)break;heap[i]=heap[parent];i=parent}heap[i]=value};
  const pop=()=>{const first=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let child=i*2+1;if(child+1<heap.length&&heap[child+1].f<heap[child].f)child++;if(heap[child].f>=last.f)break;heap[i]=heap[child];i=child}heap[i]=last}return first};
  const key=(x,y,dir)=>(y*width+x)*3+dir,seen=new Map();
  push({x:sx,y:sy,dir:0,g:0,f:distance(a,b),prev:null});
  while(heap.length){
    const state=pop(),id=key(state.x,state.y,state.dir);
    if(seen.has(id)&&seen.get(id)<state.g-.001)continue;
    if(state.x===tx&&state.y===ty){
      const path=[];for(let step=state;step;step=step.prev)path.push({x:xx[step.x],y:yy[step.y]});path.reverse();
      const result=renderPath([...start.points,...path.slice(1,-1),...finish.points.slice().reverse()]);
      return obstacleScore(result.segments,nodes,source,target)===0?result:null;
    }
    for(const [dx,dy,dir] of [[1,0,1],[-1,0,1],[0,1,2],[0,-1,2]]){
      const x=state.x+dx,y=state.y+dy;if(x<0||x>=width||y<0||y>=height)continue;
      const from={x:xx[state.x],y:yy[state.y]},to={x:xx[x],y:yy[y]};if(blocked(from,to))continue;
      const g=state.g+distance(from,to)+(state.dir&&state.dir!==dir?16:0)+collisionScore([[from,to]],previous)*2;
      const next=key(x,y,dir);if(seen.has(next)&&seen.get(next)<=g)continue;seen.set(next,g);
      push({x,y,dir,g,f:g+Math.abs(to.x-b.x)+Math.abs(to.y-b.y),prev:state});
    }
  }
  return null;
}
function separateParallel(line,previous,nodes,source,target){
  let best=line;
  for(let pass=0;pass<3;pass++){
    let replacement=null,score=collisionScore(best.segments,previous);
    const points=[best.segments[0][0],...best.segments.map(([,end])=>end)];
    for(let i=0;i<best.segments.length;i++){
      const [a,b]=best.segments[i],horizontal=Math.abs(a.y-b.y)<.01;
      if(distance(a,b)<12)continue;
      for(const [c,d] of previous){
        if(horizontal!==(Math.abs(c.y-d.y)<.01))continue;
        const fixed=horizontal?a.y:a.x,other=horizontal?c.y:c.x,gap=Math.abs(fixed-other);
        if(gap>=18)continue;
        const range=horizontal?[a.x,b.x,c.x,d.x]:[a.y,b.y,c.y,d.y];
        const overlap=Math.min(Math.max(range[0],range[1]),Math.max(range[2],range[3]))-
          Math.max(Math.min(range[0],range[1]),Math.min(range[2],range[3]));
        if(overlap<=12)continue;
        const magnitude=20-gap;
        for(const shift of [Math.sign(fixed-other||1)*magnitude,-Math.sign(fixed-other||1)*magnitude]){
          const moved=p=>horizontal?{x:p.x,y:p.y+shift}:{x:p.x+shift,y:p.y};
          const candidate=renderPath([...points.slice(0,i+1),moved(a),moved(b),...points.slice(i+1)]);
          if(obstacleScore(candidate.segments,nodes,source,target))continue;
          const cost=collisionScore(candidate.segments,previous);
          if(cost<score){score=cost;replacement=candidate}
        }
      }
    }
    if(!replacement)break;
    best=replacement;
  }
  return best;
}
export function route(a,b,edge,style,used,lane=0,nodes=[]){
  const slots=portSlots.get(used)||new Map();
  const options=choices(a,b,edge.fromAnchor,edge.toAnchor,used).map(option=>({
    ...option,
    p:spreadPoint(a,option.i,slots.get(portKey(a,option.i))||0),
    q:spreadPoint(b,option.j,slots.get(portKey(b,option.j))||0)
  }));
  const reserve=option=>{
    for(const [node,key] of [[a,option.i],[b,option.j]]){
      const port=portKey(node,key);slots.set(port,(slots.get(port)||0)+1);
    }
    portSlots.set(used,slots);
    used.push([option.p,option.q]);
  };
  const fast=!!edge.fast;
  if(style==='orthogonal'){
    const previous=routedSegments.get(used)||[];
    if(previous.length)for(const option of options)
      option.cost+=(!edge.fromAnchor?portCongestion(option.p,previous):0)+(!edge.toAnchor?portCongestion(option.q,previous):0);
    options.sort((x,y)=>x.cost-y.cost);
    let best,bestOption,score=Infinity,bestObstacle=Infinity,bestCollision=Infinity;
    // A small anchor shortlist lets the full path avoid crowded stubs as well as bends.
    for(const option of options.slice(0,(fast||!!(edge.fromAnchor&&edge.toAnchor))?1:nodes.length?24:10)){
      const step=Math.max(20,Math.min(34,distance(option.p,option.q)*.1));
      const offsets=fast?[0]:[0,...Array.from({length:6},(_,i)=>[step*(i+1),-step*(i+1)]).flat()];
      const startCount=used.filter(([x,y])=>distance(x,option.p)<1||distance(y,option.p)<1).length;
      const endCount=used.filter(([x,y])=>distance(x,option.q)<1||distance(y,option.q)<1).length;
      const fan=n=>n?(n%2?1:-1)*Math.ceil(n/2)*22:0;
      for(const offset of offsets){
        const candidate=orthogonal(option.p,option.q,option.i,option.j,lane+offset,fan(startCount),fan(endCount));
        const obstacle=obstacleScore(candidate.segments,nodes,a,b);
        const collision=collisionScore(candidate.segments,previous);
        const cost=option.cost+candidate.length*.12+collision*3+obstacle+Math.abs(offset)*.35;
        if(cost<score){score=cost;best=candidate;bestOption=option;bestObstacle=obstacle;bestCollision=collision}
      }
    }
    if(!fast&&(bestObstacle||bestCollision)&&nodes.length){
      for(const option of options.slice(0,edge.fromAnchor&&edge.toAnchor?1:6)){
        const startCount=used.filter(([x,y])=>distance(x,option.p)<1||distance(y,option.p)<1).length;
        const endCount=used.filter(([x,y])=>distance(x,option.q)<1||distance(y,option.q)<1).length;
        const fan=n=>n?(n%2?1:-1)*Math.ceil(n/2)*22:0;
        const candidate=detour(option.p,option.q,option.i,option.j,fan(startCount),fan(endCount),nodes,previous,a,b);
        if(!candidate)continue;
        const cost=option.cost+candidate.length*.12+collisionScore(candidate.segments,previous)*3;
        if(cost<score){score=cost;best=candidate;bestOption=option}
        if(collisionScore(candidate.segments,previous)===0)break;
      }
    }
    if(previous.length&&best.segments.length)best=separateParallel(best,previous,nodes,a,b);
    reserve(bestOption);
    routedSegments.set(used,[...previous,...best.segments]);
    return best;
  }
  const {i:k,j:l,p,q}=options[0];reserve(options[0]);
  const bend=Math.max(35,Math.min(140,distance(p,q)*.4)),span=Math.max(1,distance(p,q));
  const control=(v,key)=>({x:v.x+bend*anchors[key][2]-(q.y-p.y)*lane/span,y:v.y+bend*anchors[key][3]+(q.x-p.x)*lane/span});
  const c=control(p,k),d=control(q,l);
  return {d:'M '+xy(p)+' C '+xy(c)+', '+xy(d)+', '+xy(q),pointAt(t){return mix(mix(mix(p,c,t),mix(c,d,t),t),mix(mix(c,d,t),mix(d,q,t),t),t)}};
}

// Stable layer ordering even for graphs with feedback loops.
export function preventOverlaps(nodes,obstacles=[],gap=24){
  const occupied=[...obstacles];
  for(const n of [...nodes].sort((a,b)=>a.x-b.x||a.y-b.y)){
    for(let attempt=0;attempt<occupied.length+1;attempt++){
      const collisions=occupied.filter(o=>n.x<o.x+200+gap&&n.x+200+gap>o.x&&n.y<o.y+96+gap&&n.y+96+gap>o.y);
      if(!collisions.length)break;
      n.y=Math.max(...collisions.map(o=>o.y+96+gap));
    }
    occupied.push(n);
  }
  return nodes;
}
export function arrange(nodes,edges,obstacles=[]){
  const rows=new Map(nodes.map(n=>[n.id,{n,previous:[],next:[],rank:0}]));
  for(const e of edges){const a=rows.get(e.from),b=rows.get(e.to);if(a&&b){a.next.push(b);b.previous.push(a)}}
  const pending=new Set(rows.values()),layers=[];
  while(pending.size){
    const ready=[...pending].filter(v=>v.previous.every(p=>!pending.has(p)));
    if(!ready.length)ready.push(pending.values().next().value);
    for(const v of ready){pending.delete(v);(layers[v.rank]??=[]).push(v);for(const n of v.next)if(pending.has(n))n.rank=Math.max(n.rank,v.rank+1)}
  }
  layers.forEach((layer,col)=>{
    const center=v=>{const before=v.previous.filter(p=>p.rank<col);return before.length?before.reduce((n,p)=>n+p.n.y,0)/before.length:v.n.y};
    layer.sort((a,b)=>center(a)-center(b)||a.n.y-b.n.y).forEach(({n},row)=>{n.x=32+col*290;n.y=32+row*148});
  });
  preventOverlaps(nodes,obstacles);
}
