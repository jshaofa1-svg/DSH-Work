const el=(tag,text)=>{
  const element=document.createElement(tag);
  if(text!==undefined) element.textContent=text;
  return element;
};
const kindOf=node=>node?.id?.startsWith('dept-sec-')?'department':
  node?.id?.startsWith('staff-') && node.bot?'staff':null;

// No native text enters the draft. Only explicitly edited workflow fields and
// attachment names go through onChange and the ordinary publication review.
export function mountProfileEditor(container,{node,readOnly=false,onChange}) {
  const kind=kindOf(node);
  if(!kind) return;
  const details=el('details'), title=el('summary',kind==='staff'?'员工简介、提示词与能力':'部门简介与提示词');
  details.append(title);
  const panel=el('div');
  details.append(panel);container.append(details);
  let loaded=false;
  function change(key,value) {
    if(readOnly) return;
    node.profile={...node.profile,[key]:value};
    onChange?.();
  }
  function textField(key,label,ai,max) {
    const field=el('label',label), input=el('textarea');
    input.value=node.profile?.[key]||'';input.maxLength=max;input.readOnly=readOnly;
    if(ai) {input.dataset.aiField=ai;input.dataset.aiName=node.name+' · '+label;}
    input.addEventListener('input',()=>change(key,input.value));
    field.append(input);panel.append(field);
  }
  function renderEdit() {
    if(kind==='staff') textField('role','流程角色','role',20);
    textField('description',kind==='staff'?'岗位简介':'部门简介','description',8000);
    textField('prompt',kind==='staff'?'岗位提示词':'部门提示词','prompt',16000);
    if(kind==='department') panel.append(el('p','发布后，部门简介和提示词会进入成员的流程提示词。'));
  }
  async function load() {
    if(loaded || !details.open) return;
    loaded=true;panel.replaceChildren();
    renderEdit();
    if(kind==='department') return;
    if(readOnly) {panel.append(el('p','历史版本仅显示已发布的流程字段。'));return;}
    const live=el('div','正在读取原生岗位属性…');panel.append(live);
    try {
      const response=await fetch('/api/profile?node='+encodeURIComponent(node.id),{cache:'no-store'});
      const data=await response.json();
      if(!response.ok) throw Error(data.error||'原生属性读取失败');
      if(!details.isConnected) return;
      live.replaceChildren();
      for(const [name,value] of [['宿主岗位',data.role],['宿主提示词（含生效流程）',data.instructions]]) {
        const label=el('label',name), input=el('textarea');
        input.value=value;input.readOnly=true;label.append(input);live.append(label);
      }
      live.append(el('p','工具权限预设：'+(data.permission||'宿主默认')+'。计算机控制：'+(data.computerEnabled?'已启用':'全局关闭')+'，员工级别 '+data.computerLevel+'。这些设置由宿主管理。'));
      const box=el('fieldset');box.append(el('legend','MCP、Skill 与能力包'));
      const pending=node.profile?.attachment;
      const wanted=new Set(pending?.expect===data.capabilityBase?pending.names:data.attached);
      if(pending && pending.expect!==data.capabilityBase && [...wanted].sort().join()!==[...pending.names].sort().join()) {
        box.append(el('p','宿主绑定已更新。勾选时将以当前绑定为基础，发布前会校验版本。'));
      }
      if(!data.catalog.length) box.append(el('p','宿主尚未登记可绑定的能力。'));
      for(const item of data.catalog) {
        const label=el('label'),check=el('input');check.type='checkbox';
        check.checked=wanted.has(item.name);check.disabled=data.nativeVersion!==1;
        check.addEventListener('change',()=>{
          if(check.checked) wanted.add(item.name);else wanted.delete(item.name);
          change('attachment',{names:[...wanted],expect:data.capabilityBase});
        });
        label.append(check,document.createTextNode(item.kind+' · '+item.name));box.append(label);
      }
      live.append(box,el('p','绑定只在发布时保存。连接状态和实际调用结果可在宿主中查看。'));
    } catch(error) {
      live.replaceChildren(el('p',error.message));
      const retry=el('button','重新读取原生属性');retry.type='button';
      retry.onclick=()=>{loaded=false;load();};live.append(retry);
    }
  }
  details.addEventListener('toggle',load);
}
