import {fieldLabels, layerView, previewPatch, assertShareable} from './ai-patch.js';

const make=(tag,label='',className='')=>{
  const el=document.createElement(tag); if(label)el.textContent=label;if(className)el.className=className;return el;
};
const button=(label,action)=>{
  const el=make('button',label);el.type='button';el.onclick=action;return el;
};
const selector='textarea[data-ai-field],input[data-ai-field],#fields textarea[data-k],#fields input[data-k],#fields textarea[data-edge-key]';
const clip=(s,n)=>String(s || '').slice(0,n);
const keyOf=el=>el.dataset.aiField || el.dataset.edgeKey || el.dataset.k;
async function request(mode,body) {
  const response=await fetch('/api/ai/'+mode,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'智脑请求失败');
  return data;
}

export function mountAI({getState,commit}) {
  const workspace=document.querySelector('#workspace');
  const dock=make('section','','ai-dock'), panel=make('section','','ai-panel glass');
  const toggle=button('智脑助手',()=>{setOpen(panel.hidden)});toggle.className='ai-toggle glass';
  panel.id='aiChatPanel';panel.hidden=true;toggle.setAttribute('aria-controls',panel.id);toggle.setAttribute('aria-expanded','false');
  const heading=make('header'), title=make('h2','智脑助手'), close=button('收起',()=>setOpen(false));
  heading.append(title,close);
  const scope=make('small','','ai-scope'), log=make('div','','ai-log');
  log.setAttribute('role','log');log.setAttribute('aria-live','polite');
  const form=make('form'), composer=make('textarea'), send=make('button','发送');
  composer.placeholder='询问本层流程，或描述要修改的内容';composer.setAttribute('aria-label','智脑聊天内容');composer.dataset.aiField='chat';
  composer.maxLength=8000;composer.rows=2;send.type='submit';send.className='primary';
  const actions=make('div','','ai-actions');
  form.append(composer,actions);actions.append(send);
  const notice=make('p','','ai-notice');notice.setAttribute('role','status');
  panel.append(heading,scope,log,notice,form);dock.append(panel,toggle);workspace.append(dock);
  const dialog=make('dialog','','ai-preview'), dialogTitle=make('h2'), diff=make('div','','ai-diff'), modalActions=make('div','','ai-actions');
  dialogTitle.id='aiPreviewTitle';dialog.setAttribute('aria-labelledby',dialogTitle.id);
  const cancel=button('取消',()=>dialog.close()), apply=button('应用到草稿',()=>{});
  apply.className='primary';modalActions.append(cancel,apply);dialog.append(dialogTitle,diff,modalActions);workspace.append(dialog);
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  let activeLayer='',generation=0,history=[],pending=false,reviewNumber=0,editing=false;
  const remembered=new Map();
  function setOpen(open){
    refresh();if(dock.hidden)return;
    panel.hidden=!open;toggle.hidden=open;toggle.setAttribute('aria-expanded',String(open));
    if(open)composer.focus();else toggle.focus();
  }
  function say(text){notice.textContent=text; if(window.__dshStatus)window.__dshStatus(text);else{const status=document.querySelector('#status');if(status)status.textContent=text;}}
  function row(role,text){
    const item=make('article','','ai-message'), name=make('small',role==='user'?'你':'智脑'), body=make('p',text);
    item.append(name,body);log.append(item);log.scrollTop=log.scrollHeight;return item;
  }
  function showDiff(title,changes,onApply,label) {
    dialogTitle.textContent=title;diff.replaceChildren();
    for(const entry of changes){
      const section=make('section');section.append(make('strong',entry.what));
      if(entry.before!==undefined)section.append(make('small','原文'),make('pre',entry.before||'（空）'));
      section.append(make('small','建议'),make('pre',entry.after||'（空）'));diff.append(section);
    }
    apply.textContent=label;apply.onclick=()=>{dialog.close();try{onApply()}catch(err){say(err.message)}};
    if(!dialog.open)dialog.showModal();
  }
  function contextFor(el,state) {
    const byId=id=>state.doc.nodes.find(n=>n.id===id);
    const edge=state.doc.edges.find(e=>e.id===state.selectedEdge);
    if(el.closest('[data-local-only="true"]') || edge?.localOnly === true)throw Error('此内容已标记为仅限本机');
    assertShareable(state.doc,[state.current,state.selected,edge?.from,edge?.to]);
    return {layer:clip(byId(state.current)?.name,120),
      target:clip(el.dataset.aiName || (edge?edge.label:byId(state.selected)?.name),120),
      type:clip(edge?'连线':byId(state.selected)?.type,60),
      ...(edge?{from:clip(byId(edge.from)?.name,120),to:clip(byId(edge.to)?.name,120)}:{})};
  }
  function fieldId(el,state) {
    return JSON.stringify([state.current,el===composer?'chat':state.selectedEdge||state.selected,el.dataset.aiName||'',keyOf(el)]);
  }
  function editable(el) {
    const state=getState();return state.doc&&!state.readOnly&&el.isConnected&&!el.disabled&&!el.readOnly;
  }
  function write(el,value){
    el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}));
  }
  function decorate(el){
    const field=keyOf(el);
    if (!Object.hasOwn(fieldLabels,field)||['x','y'].includes(field)||el.dataset.aiMounted||el.readOnly||el.disabled)return;
    el.dataset.aiMounted='true';
    const group=make('div','','ai-field-tools'), polish=button('润色',async()=>{
      if(!editable(el))return;
      const state=getState(),id=fieldId(el,state),text=el.value;
      if(!text.trim()){say('请先输入需要润色的文字');el.focus();return}
      const valid=()=>editable(el)&&fieldId(el,getState())===id&&el.value===text;
      polish.disabled=true;polish.textContent='润色中…';
      try{
        const result=await request('polish',{field,text,context:contextFor(el,state)});
        if(el.maxLength>0&&result.text.length>el.maxLength)throw Error('润色结果超出此字段的长度限制');
        if(!valid())throw Error('原文或编辑对象已变化，请重新润色');
        showDiff('润色预览',[{what:fieldLabels[field],before:text,after:result.text}],()=>{
          if(!valid())throw Error('原文或编辑对象已变化，请重新润色');
          remembered.set(id,{before:text,after:result.text});
          write(el,result.text);restore.hidden=false;say('已采用润色，可撤回');
        },'采用润色');
      }catch(err){say(err.message)}finally{polish.disabled=false;polish.textContent='润色'}
    }),restore=button('撤回润色',()=>{
      if(!editable(el))return;
      const id=fieldId(el,getState()),entry=remembered.get(id);
      if(!entry||el.value!==entry.after){say('原文已经变化，请使用编辑器撤销');return}
      remembered.delete(id);write(el,entry.before);restore.hidden=true;say('已恢复润色前的文字');
    });
    polish.setAttribute('aria-label','润色'+fieldLabels[field]);
    restore.hidden=remembered.get(fieldId(el,getState()))?.after!==el.value;
    group.append(polish,restore);
    if(el===composer)actions.prepend(group);else el.insertAdjacentElement('afterend',group);
  }
  function refresh(){
    const state=getState(),enabled=!!state.doc&&!state.readOnly,layer=enabled?state.current:'';
    if(layer!==activeLayer||editing!==enabled){
      activeLayer=layer;editing=enabled;generation++;reviewNumber++;history=[];pending=false;
      log.replaceChildren();notice.textContent='';composer.value='';send.disabled=false;composer.disabled=false;
      remembered.delete(JSON.stringify([layer,'chat','','chat']));
      const undo=composer.nextElementSibling?.querySelector('.ai-field-tools button:nth-child(2)');if(undo)undo.hidden=true;
      if(dialog.open)dialog.close();
    }
    dock.hidden=!enabled;
    if(!enabled){panel.hidden=true;toggle.hidden=false;toggle.setAttribute('aria-expanded','false');return}
    const parent=state.doc.nodes.find(n=>n.id===layer);scope.textContent='当前画布 · '+(parent?.name||'');
    decorate(composer);
    document.querySelectorAll(selector).forEach(decorate);
  }
  form.addEventListener('submit',async e=>{
    e.preventDefault();refresh();
    if(pending||!editing||!composer.value.trim())return;
    const state=getState(),message=composer.value.trim(),epoch=generation,ticket=++reviewNumber;
    let view;try{view=layerView(state)}catch(err){say(err.message);return}
    pending=true;send.disabled=true;composer.disabled=true;row('user',message);notice.textContent='正在生成建议…';
    try{
      const answer=await request('chat',{message,context:view.context,history:history.slice(-6)});
      refresh();if(epoch!==generation)return;
      const item=row('assistant',answer.message);history.push({role:'user',content:clip(message,1200)},{role:'assistant',content:clip(answer.message,1200)});
      history=history.slice(-6);composer.value='';notice.textContent='';
      if(answer.patch?.length){
        const preview=()=>{
          refresh();const live=getState();
          if(epoch!==generation||ticket!==reviewNumber||live.readOnly||layerView(live).signature!==view.signature)
            throw Error('当前画布或建议已变化，请重新生成');
          return previewPatch(live,answer.patch);
        };
        const proposed=preview();
        const review=button('预览 '+proposed.changes.length+' 项修改',()=>{
          try{showDiff('画布修改预览',preview().changes,()=>{
            // Rebuild on the latest document to preserve unrelated edits outside the current layer.
            commit(preview().doc);review.disabled=true;reviewNumber++;say('已应用到草稿，可用 ⌘Z 或 Ctrl+Z 撤销');
          },'应用到草稿')}catch(err){say(err.message)}
        });
        item.append(review);log.scrollTop=log.scrollHeight;
      }
    }catch(err){if(epoch===generation)say(err.message)}
    finally{if(epoch===generation){pending=false;send.disabled=false;composer.disabled=false}}
  });
  composer.addEventListener('keydown',e=>{
    if((e.metaKey||e.ctrlKey)&&e.key==='Enter'&&!e.isComposing){e.preventDefault();form.requestSubmit()}
  });
  // Fields and profile forms can be rebuilt separately from the graph.
  const observer=new MutationObserver(records=>{
    for(const record of records)for(const el of record.addedNodes)if(el.nodeType===1){
      if(el.matches(selector))decorate(el);
      el.querySelectorAll(selector).forEach(decorate);
    }
  });
  observer.observe(workspace,{childList:true,subtree:true});refresh();
  return {refresh};
}
