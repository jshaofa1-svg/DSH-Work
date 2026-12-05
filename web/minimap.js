export function minimapLayout(nodes,camera,viewport,width=220,height=140){
  const visible={left:-camera.x/camera.scale,top:-camera.y/camera.scale,
    right:(viewport.width-camera.x)/camera.scale,bottom:(viewport.height-camera.y)/camera.scale};
  const left=Math.min(visible.left,...nodes.map(n=>n.x))-30,top=Math.min(visible.top,...nodes.map(n=>n.y))-30;
  const right=Math.max(visible.right,...nodes.map(n=>n.x+200))+30,bottom=Math.max(visible.bottom,...nodes.map(n=>n.y+96))+30;
  const scale=Math.min(width/(right-left),height/(bottom-top));
  const offsetX=(width-(right-left)*scale)/2,offsetY=(height-(bottom-top)*scale)/2;
  const x=value=>offsetX+(value-left)*scale,y=value=>offsetY+(value-top)*scale;
  return {nodes:nodes.map(n=>({id:n.id,type:n.type,x:x(n.x),y:y(n.y),width:200*scale,height:96*scale})),
    viewport:{x:x(visible.left),y:y(visible.top),width:(visible.right-visible.left)*scale,height:(visible.bottom-visible.top)*scale},
    worldAt:(px,py)=>({x:left+(px-offsetX)/scale,y:top+(py-offsetY)/scale})};
}
