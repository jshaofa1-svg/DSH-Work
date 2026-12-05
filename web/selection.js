export function insideBox(nodes,box){
  const left=Math.min(box.x1,box.x2),right=Math.max(box.x1,box.x2),top=Math.min(box.y1,box.y2),bottom=Math.max(box.y1,box.y2);
  return nodes.filter(n=>n.type!=='boundary'&&n.x<right&&n.x+200>left&&n.y<bottom&&n.y+96>top).map(n=>n.id);
}
export function alignNodes(nodes,ids,operation){
  const selected=nodes.filter(n=>ids.has(n.id)&&n.type!=='boundary');
  if(selected.length<2)return 0;
  if(operation==='left'){
    selected.sort((a,b)=>a.y-b.y||a.x-b.x);
    const left=Math.min(...selected.map(n=>n.x));let next=-Infinity;
    for(const n of selected){n.x=left;n.y=Math.max(n.y,next);next=n.y+120}
  }else if(operation==='top'){
    selected.sort((a,b)=>a.x-b.x||a.y-b.y);
    const top=Math.min(...selected.map(n=>n.y));let next=-Infinity;
    for(const n of selected){n.y=top;n.x=Math.max(n.x,next);next=n.x+224}
  }else if(operation==='horizontal'||operation==='vertical'){
    const horizontal=operation==='horizontal',axis=horizontal?'x':'y',minimum=horizontal?224:120;
    selected.sort((a,b)=>a[axis]-b[axis]||a.id.localeCompare(b.id));
    const start=selected[0][axis],end=selected.at(-1)[axis],step=Math.max(minimum,(end-start)/(selected.length-1));
    selected.forEach((n,i)=>{n[axis]=Math.round(start+i*step)});
  }else throw Error('未知对齐方式');
  return selected.length;
}
