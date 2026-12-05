const clamp = scale => Math.max(.25, Math.min(2, scale));
export function zoomAt(camera, point, requested) {
  const scale = clamp(requested);
  const ratio = scale / camera.scale;
  return {scale, x:point.x - (point.x - camera.x) * ratio, y:point.y - (point.y - camera.y) * ratio};
}
export function frameNodes(nodes, box, actualSize = false) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const n of nodes) {
    left = Math.min(left, n.x); top = Math.min(top, n.y);
    right = Math.max(right, n.x + 200); bottom = Math.max(bottom, n.y + 96);
  }
  if (!nodes.length) return {scale:1, x:box.x + box.width/2, y:box.y + box.height/2};
  const scale = actualSize ? 1 : clamp(Math.min(1, box.width/(right-left), box.height/(bottom-top)));
  return {scale, x:box.x + box.width/2 - (left+right)*scale/2, y:box.y + box.height/2 - (top+bottom)*scale/2};
}

export function attachCamera(view, board, readout, onBlank, onChange=()=>{}) {
  let camera = {x:0, y:0, scale:1};
  let ready=false;
  const pointers = new Map();
  let moved = false;
  function set(next) {
    camera = next;
    board.style.transform = `translate(${next.x}px,${next.y}px) scale(${next.scale})`;
    const pitch = 22 * next.scale;
    view.style.backgroundSize = pitch+'px '+pitch+'px';
    view.style.backgroundPosition = next.x+'px '+next.y+'px';
    readout.textContent = Math.round(next.scale*100)+'%';
    readout.title = '恢复 100% 并居中';
    if(ready)onChange();
  }
  function local(clientX, clientY) {
    const rect = view.getBoundingClientRect();
    return {x:clientX - rect.left, y:clientY - rect.top};
  }
  function world(clientX, clientY) {
    const p = local(clientX,clientY);
    return {x:(p.x-camera.x)/camera.scale, y:(p.y-camera.y)/camera.scale};
  }
  view.addEventListener('wheel', event => {
    event.preventDefault();
    if (event.buttons || pointers.size) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? view.clientHeight : 1;
    const sensitivity = event.ctrlKey ? .009 : .002;
    set(zoomAt(camera,local(event.clientX,event.clientY),camera.scale*Math.exp(-event.deltaY*unit*sensitivity)));
  }, {passive:false});
  view.addEventListener('pointerdown', e => {
    if (e.button !== 0 || e.target.closest('.node,[data-edge]')) return;
    if (!pointers.size) moved = false;
    pointers.set(e.pointerId,local(e.clientX,e.clientY));
    if (pointers.size > 1) moved = true;
    view.setPointerCapture(e.pointerId);
    view.classList.add('panning');
  });
  const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
  const midpoint = (a,b) => ({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  view.addEventListener('pointermove', e => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const next = local(e.clientX,e.clientY);
    pointers.set(e.pointerId,next);
    const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const a = midpoint(prev,other), b = midpoint(next,other);
      const zoomed = zoomAt(camera,a,camera.scale*distance(next,other)/Math.max(1,distance(prev,other)));
      set({...zoomed,x:zoomed.x+b.x-a.x,y:zoomed.y+b.y-a.y});
    } else {
      if (distance(next,prev) > 0) moved = true;
      set({...camera,x:camera.x+next.x-prev.x,y:camera.y+next.y-prev.y});
    }
  });
  function end(e) {
    if (!pointers.delete(e.pointerId) || pointers.size) return;
    view.classList.remove('panning');
    if (!moved && e.type === 'pointerup') onBlank();
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) view.addEventListener(type,end);
  set(camera);
  ready=true;
  return {set, world, get scale(){return camera.scale},get state(){return {...camera}}};
}
