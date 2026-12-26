/* Fixture only. No auth credentials or production network. */
(() => {
  const sections={}; let dirty=false;
  const get=id=>document.getElementById(id);
  const response=async (url,options)=>{const r=await fetch(url,options);return r.json();};
  const client={from(table){return {select(){return this;},order(){return this;},then(resolve,reject){return response('/api/fixture?table='+encodeURIComponent(table)).then(resolve,reject);},update(){return this;},delete(){return this;},eq(){return Promise.resolve({error:{message:'Операция отключена в локальном стенде; используйте форму результата.'}});}};},rpc(name,args){return response('/api/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,args})});}};
  window.SiteAdmin={
    registerSection:(name,v)=>{sections[name]=v;},createElement(tag,{text,className}={}){const e=document.createElement(tag);e.className=className||'';e.textContent=text||'';return e;},
    createStateBlock:text=>Object.assign(document.createElement('p'),{textContent:text}),
    confirmDiscard:()=>!dirty||confirm('Отменить несохранённые локальные изменения?'),todayAsInputValue:()=> '2026-12-25',formatDate:x=>x,
    setDirty(_,value){dirty=value;},setSectionBusy(){},hideMessage(){get('message').hidden=true;},showMessage(text,type){const msg=get('message');msg.hidden=false;msg.className='message '+(type||'');msg.textContent=text;},readableError:(e,fallback)=>e?.message||fallback,getClient:()=>client
  };
  window.addEventListener('DOMContentLoaded',async()=>{get('dashboard').hidden=false;get('account-label').textContent='Локальный администратор (синтетические данные)';get('logout-button').hidden=true;document.querySelectorAll('[data-admin-section]').forEach(s=>s.hidden=s.dataset.adminSection!=='results');await sections.results.activate();});
})();
