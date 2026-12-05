export function searchWorkflow(doc,bots,query,limit=40){
  const term=String(query||'').trim().toLocaleLowerCase();
  if(!term)return [];
  const nodes=new Map(doc.nodes.map(n=>[n.id,n]));
  const botNames=new Map(bots.map(b=>[b.id,b.name]));
  const path=n=>{const names=[];for(let p=n;p;p=nodes.get(p.parent))names.unshift(p.name);return names.join(' › ')};
  const results=[];
  for(const n of doc.nodes){
    if(n.type==='boundary')continue;
    const fields=[n.name,n.bot,botNames.get(n.bot),n.input,n.output,n.gate].map(v=>String(v||'').toLocaleLowerCase());
    const score=fields[0]===term?0:fields[0].includes(term)?1:fields[2]===term?2:fields[2].includes(term)?3:fields.some(v=>v.includes(term))?4:Infinity;
    if(Number.isFinite(score))results.push({nodeId:n.id,layerId:n.parent,title:n.name,path:path(n),kind:n.type,score});
  }
  for(const e of doc.edges){
    if(![e.label,e.condition,e.artifact].some(v=>String(v||'').toLocaleLowerCase().includes(term)))continue;
    const from=nodes.get(e.from),to=nodes.get(e.to);
    if(from&&to)results.push({nodeId:to.id,layerId:to.parent,edgeId:e.id,title:(e.label||'交接')+' · '+from.name+' → '+to.name,path:path(to),kind:'edge',score:5});
  }
  return results.sort((a,b)=>a.score-b.score||a.path.localeCompare(b.path)).slice(0,limit);
}
