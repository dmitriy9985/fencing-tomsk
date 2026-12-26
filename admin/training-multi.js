/* Multiple dates orchestrate the existing atomic one-day RPC. Never access MAX directly. */
(() => {
  "use strict";
  function setup({root,api,schedule,refresh,isBusy}) {
    const get=id=>root.querySelector('#'+id),dialog=get('training-multi-dialog'),form=get('training-multi-form');
    const openButton=get('training-multi-open'),clearButton=get('training-multi-clear'),selectedLabel=get('training-multi-selected');
    const preview=form.querySelector('[data-multi-preview]'),submit=form.querySelector('[data-multi-submit]'),statusButton=form.querySelector('[data-multi-status]'),closeButton=form.querySelector('[data-multi-close]'),items=form.querySelector('[data-multi-items]'),summary=form.querySelector('[data-multi-summary]'),error=form.querySelector('[data-multi-error]'),reason=form.elements.reason;
    const chosen=new Map();let operation=[],busy=false,trigger=null,recovered=false,owner=null,journalBlocked=false;
    const journalKey="training:multi-day-v1";
    // Use A2 account+tab scoped storage, with only date/action/UUID/outcome.
    // Never persist free text, notifications, expected snapshots or recipients.
    const unresolved=x=>x.state==="uncertain"||x.uncertainHistory;
    const sameAccount=()=>Boolean(owner&&api.getUser()?.id===owner);
    const selectionLocked=()=>busy||journalBlocked||operation.some(x=>x.attempted||x.state==="saved"||unresolved(x));
    const persist=()=>sameAccount()&&api.writeLocal(journalKey,operation.length?{version:1,items:operation.map(x=>({day:x.day,action:x.action,request:x.request,state:x.state==="ready"?"idle":x.state,attempted:!!x.attempted,uncertainHistory:!!x.uncertainHistory}))}:null);
    function resume(){
      const id=api.getUser()?.id;if(!id||owner===id)return;close();chosen.clear();operation=[];reason.value='';recovered=false;journalBlocked=false;owner=id;
      const stored=api.readLocal(journalKey);if(!stored){syncSelection();return;}
      if(stored.version!==1||!Array.isArray(stored.items)||stored.items.length>31||stored.items.some(x=>!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||!/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(x.request)||!["cancel","restore"].includes(x.action))) {journalBlocked=true;syncSelection();return;}
      recovered=true;operation=stored.items.map(x=>({day:x.day,action:x.action,request:x.request,attempted:!!x.attempted,uncertainHistory:!!x.uncertainHistory,state:x.attempted?"uncertain":"idle"}));
      operation.forEach(x=>chosen.set(x.day,x.action));reason.value="";render();
    }
    const labels={idle:'Требуется предпросмотр',ready:'Готово к подтверждению',conflict:'Конфликт — нужен новый предпросмотр',uncertain:'Сохранение не подтверждено — сначала проверить статус',saved:'Сохранено'};
    const word=(n,forms)=>n%100>=11&&n%100<=14?forms[2]:n%10===1?forms[0]:n%10>=2&&n%10<=4?forms[1]:forms[2];
    const delivery={saved:'Без нового уведомления',queued:'В очереди MAX',sent:'Отправлено',error:'Ошибка MAX',unknown:'Доставка не подтверждена — повторная отправка запрещена',expired:'Срок отправки истёк',superseded:'Уведомление заменено',unchecked:'Статус MAX не проверен'};
    function syncSelection() {
      const count=chosen.size;if(journalBlocked){selectedLabel.textContent="Журнал операции повреждён. Проверьте расписание перед повтором.";openButton.disabled=clearButton.disabled=true;return;}selectedLabel.textContent=count?`Выбрано дат: ${count}. `+[...chosen.keys()].sort().map(schedule.dayLabel).join('; '):'Даты не выбраны.';
      openButton.disabled=!count&&!operation.length;clearButton.disabled=!count||busy||operation.some(unresolved);
      const locked=selectionLocked();
      root.querySelectorAll('[data-training-multi-date]').forEach(el=>{el.checked=chosen.has(el.dataset.trainingMultiDate);el.disabled=locked;});
      if(locked&&!busy)selectedLabel.textContent+=' Изменение выбора недоступно после отправки; откройте итоги или сверьте их перед новой операцией.';
      openButton.textContent=operation.length&&operation.some(x=>x.attempted||unresolved(x))?'Открыть результаты операции':'Проверить выбранные даты';
    }
    function addChoice(card,day,action) {
      const label=schedule.element('label','','checkbox-label training-multi-choice');const input=document.createElement('input');input.type='checkbox';input.dataset.trainingMultiDate=day;input.checked=chosen.has(day);
      label.append(input,schedule.element('span',`Выбрать дату · ${action==='restore'?'восстановить':'отменить'}`));
      input.disabled=selectionLocked();
      input.addEventListener('change',()=>{
        if(selectionLocked()){input.checked=chosen.has(day);return;}
        if(input.checked&&!chosen.has(day)&&chosen.size>=31){input.checked=false;return;}
        const prior=operation,priorAction=chosen.get(day),had=chosen.has(day);
        if(input.checked)chosen.set(day,action);else chosen.delete(day);
        // A prepared but never submitted batch is still a selection. Retain all
        // other request IDs/snapshots; only add/remove this date. An attempted
        // batch is locked to avoid dropping an unresolved idempotency receipt.
        if(prior.length){
          operation=input.checked?[...prior.filter(x=>x.day!==day),prior.find(x=>x.day===day)||{day,action,request:crypto.randomUUID(),state:"idle"}].sort((a,b)=>a.day.localeCompare(b.day)):prior.filter(x=>x.day!==day);
          if(!persist()){operation=prior;if(had)chosen.set(day,priorAction);else chosen.delete(day);api.showMessage("Журнал операции недоступен. Выбор не изменён.","error");}
          render();
        }else syncSelection();
      });
      card.append(label);
    }
    function args(x,apply=false){return {p_day:x.day,p_action:x.action,p_reason:x.action==='cancel'?x.reason??null:null,...(apply?{p_expected:x.expected,p_request:x.request}: {})};}
    function render(){
      const ready=operation.filter(x=>x.state==='ready'),saved=operation.filter(x=>x.state==='saved'),unknown=operation.filter(x=>x.state==='uncertain');
      summary.textContent=`Дат: ${operation.length}. Готово: ${ready.length}. Сохранено: ${saved.length}. Требуют проверки: ${operation.length-ready.length-saved.length}. Уведомлений к постановке в очередь: ${ready.reduce((n,x)=>n+x.noticeCount,0)}.`;
      items.replaceChildren(...operation.map(x=>{const box=schedule.element('section','','training-notification');box.dataset.multiDay=x.day;
        box.append(schedule.element('h3',`${schedule.dayLabel(x.day)} · ${x.action==='cancel'?'Отмена':'Восстановление'}`),schedule.element('p',labels[x.state]||x.state));
        if(x.state==='saved')box.append(schedule.element('p',delivery[x.delivery||'unchecked']||delivery.unchecked));
        if(x.error)box.append(schedule.element('p',x.error));
        if(x.expected){box.append(schedule.element('p',`Занятий: ${x.count}. Уведомлений: ${x.noticeCount}. Уже начались: ${x.started}. Уже отменены: ${x.cancelled}. Перенесены на другую дату: ${x.movedOut}.`));
          if(x.deadline&&x.state!=='saved')box.append(schedule.element('p',`Восстановление возможно до ${String(x.deadline).replace('T',' ').slice(0,16)} (Томск), если занятия не изменятся.`));
          const details=schedule.element('details');details.append(schedule.element('summary',x.noticeCount?'Точный текст MAX (постановка в очередь)':'Текст; новое уведомление не планируется'),schedule.element('pre',x.message,'training-message'));box.append(details);
        }return box;}));
      submit.disabled=busy||!ready.length||unknown.length>0;const notices=ready.reduce((n,x)=>n+x.noticeCount,0);
      submit.textContent=`Подтвердить: ${ready.length} ${word(ready.length,["дата","даты","дат"])} · ${notices} ${word(notices,["уведомление","уведомления","уведомлений"])}`;
      preview.disabled=busy||!operation.some(x=>x.state==='idle'||x.state==='conflict'||x.state==='ready');statusButton.disabled=busy||!operation.some(x=>x.attempted||x.state==='saved'||x.state==='uncertain');
      reason.disabled=busy||unknown.length>0||(!recovered&&operation.some(x=>x.state==='saved'));closeButton.disabled=busy;
      syncSelection();
    }
    function setBusy(value){busy=value;api.setSectionBusy('training',value);render();}
    function open(){if(isBusy()||dialog.open)return;resume();if(journalBlocked||!sameAccount())return;if(!operation.length){trigger=openButton;operation=[...chosen].sort(([a],[b])=>a.localeCompare(b)).map(([day,action])=>({day,action,request:crypto.randomUUID(),state:'idle'}));form.reset();error.textContent='';recovered=false;}else if(recovered){error.textContent='Восстановлена операция. Сначала сверьте статус; причину оставшихся отмен введите заново (текст не хранится).';}reason.parentElement.hidden=!operation.some(x=>x.action==='cancel');render();dialog.showModal();if(!persist())error.textContent='Журнал недоступен. Сохранение заблокировано до восстановления хранилища вкладки.';}
    function close(){if(dialog.open&&!busy){dialog.close();syncSelection();}}
    function reset(){if(busy)return;close();chosen.clear();operation=[];owner=null;recovered=false;journalBlocked=false;reason.value='';syncSelection();}
    function clear(){if(busy||journalBlocked||!sameAccount()||operation.some(unresolved))return;if(!api.writeLocal(journalKey,null)){api.showMessage('Журнал операции недоступен. Нельзя создать новую операцию.','error');return;}operation=[];chosen.clear();recovered=false;reason.value='';error.textContent='';syncSelection();}
    async function reconcile(){const targets=operation.filter(x=>x.attempted||x.state==='saved'||x.state==='uncertain');if(!targets.length)return;
      if(!sameAccount())return;const response=await api.getClient().rpc('training_day_request_status',{p_requests:targets.map(x=>x.request)});
      if(!sameAccount()||response.error||!Array.isArray(response.data)){error.textContent='Сверка статуса недоступна. Не повторяйте неопределённое действие.';return;}
      for(const x of targets){const row=response.data.find(r=>r.request_id===x.request);if(!row)continue;
        if(row.saved&&row.day===x.day&&row.action===x.action){x.state='saved';x.uncertainHistory=false;x.delivery=row.delivery;x.error='';}
        else if(x.state==='uncertain'&&row.delivery==='not_found'){x.state='conflict';x.uncertainHistory=true;x.expected=null;x.error='Запись не найдена. Повторите предпросмотр; тот же ключ запроса исключает дубликат.';}
      }
      persist();
    }
    async function runPreview(){if(busy||!sameAccount()||!form.reportValidity())return;error.textContent='';setBusy(true);
      try{for(const x of operation){if(!sameAccount())break;if(!['idle','conflict','ready'].includes(x.state))continue;x.reason=reason.value.trim()||null;x.expected=null;x.error='';
        try{const r=await api.getClient().rpc('training_day_change',args(x));if(r.error)throw r.error;const d=r.data;if(!d?.expected||!d.message||![0,1].includes(d.notice_count))throw Error('Точный серверный предпросмотр недоступен.');
          Object.assign(x,{state:'ready',expected:d.expected,message:d.message,count:d.count,noticeCount:d.notice_count,deadline:d.restore_before,started:d.skipped_started||0,cancelled:d.skipped_cancelled||0,movedOut:d.skipped_moved_out||0});
        }catch(e){x.state='conflict';x.error=e.message||'Предпросмотр не получен.';}}
      }finally{setBusy(false);}}
    async function apply(event){event.preventDefault();if(busy||submit.disabled||!sameAccount())return;error.textContent='';setBusy(true);
      try{for(const x of operation.filter(x=>x.state==='ready')){
        if(!sameAccount())break;x.attempted=true;x.state='uncertain';
        if(!persist()){x.state='ready';error.textContent='Журнал недоступен. Следующий запрос не отправлен.';break;}
        try{const r=await api.getClient().rpc('training_day_change',args(x,true));if(r.error)throw r.error;if(!r.data?.saved)throw Error('Сохранение не подтверждено.');x.state='saved';x.uncertainHistory=false;x.delivery=r.data.repeated?'unchecked':r.data.queued?'queued':'saved';x.error='';}
        catch(e){x.state=['40001','22023','42501'].includes(e.code)?'conflict':'uncertain';x.error=e.message||'Сохранение не подтверждено.';if(x.state==='conflict')x.expected=null;else x.uncertainHistory=true;}
        if(!persist()){error.textContent='Исход записан сервером, журнал не обновлён. Не закрывайте вкладку.';break;}}
        await reconcile();await refresh();
      }catch(e){error.textContent=e.message||'Не удалось сверить состояние операции.';}finally{setBusy(false);}}
    reason.addEventListener('input',()=>{if(operation.some(x=>x.state==='uncertain')||(!recovered&&operation.some(x=>x.state==='saved')))return;for(const x of operation){if(x.state==='saved')continue;x.state='idle';x.expected=null;x.error='';}render();});
    preview.addEventListener('click',runPreview);statusButton.addEventListener('click',async()=>{if(busy)return;setBusy(true);try{await reconcile();}catch{error.textContent='Сверка статуса недоступна.';}finally{setBusy(false);}});
    form.addEventListener('submit',apply);openButton.addEventListener('click',open);clearButton.addEventListener('click',clear);closeButton.addEventListener('click',close);
    dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});dialog.addEventListener('close',()=>{if(trigger?.isConnected)trigger.focus();syncSelection();});
    syncSelection();return {addChoice,close,reset,resume,isOpen:()=>dialog.open};
  }
  window.FFTOTrainingMulti={setup};
})();
