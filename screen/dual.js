import {get} from './api.js';
import {action,box,button,heading,item,list,node,p,select} from './dom.js';

const labels={valid:'有效',missed:'无响应',quality:'信号弱',late:'响应超时'};

export async function dual(host,id,events,work) {
  work=work??await get('room/'+id,{signal:events.signal});
  if(events.signal.aborted) return;
  const detail=box();
  const history=button('办理流水',()=>events.open('timeline',id),{class:'secondary'});
  const label=heading(2,work.desk,{'data-room':id,'data-revision':work.revision});

  if(work.state==='paired'||work.state==='waiting') {
    host.replaceChildren(label,action(history),detail);
    await trialPair(detail,work,events);
    return;
  }

  let local;
  async function refresh() {
    local?.abort();
    local=new AbortController();
    const signal=AbortSignal.any([events.signal,local.signal]);
    const scenario=field.value;
    detail.textContent='正在核对可配对样机…';
    try {
      const view=await get('room/'+id+'/dual?'+new URLSearchParams({scenario}),{signal});
      if(signal.aborted) return;
      const plans=view.plans.map((plan,index)=>{
        const roles=plan.people.map(person=>
          item(heading(3,person.deviceTitle),
            p(person.directionTitle+' · 各自 '+person.from+'–'+person.through+' 秒',
              {'data-role':person.device}),
            p('来自 '+person.originTitle,{class:'hint'})));
        return item(
          p('组合 '+(index+1),{class:'hint'}),
          list(roles),
          p('同时交流 '+plan.together.from+'–'+plan.together.through+' 秒',{'data-together':index}),
          action(button('确认配对',()=>start(plan),{'data-pair-plan':index})),
        );
      });
      detail.replaceChildren(heading(3,'双人候选'),
        p('两台样机、两个语向，同一个安静体验位。',{class:'hint'}),
        plans.length?list(plans):p('当前没有能同时落实的双人组合。',{class:'problem'}));
    } catch(error) {
      if(!signal.aborted) detail.textContent=error.message;
    }
  }
  function start(plan) {
    events.dispatch(id,'pair',{scenario:field.value,revision:plan.revision,
      people:plan.people.map(person=>({device:person.device,direction:person.direction}))});
  }
  const dualScenarios=work.scenarios.filter(row=>row.dual);
  const field=select('scenario',dualScenarios,refresh);
  field.value=dualScenarios.find(row=>row.supported)?.id??dualScenarios[0]?.id;
  host.replaceChildren(label,box(heading(3,'双人双语字幕体验'),field),action(history),detail);
  if(!dualScenarios.length) {
    detail.textContent='这个体验位没有可双人办理的字幕任务。';
    return;
  }
  await refresh();
}

async function trialPair(host,work,events) {
  const pair=work.pair;
  const detail=node('div',{'aria-live':'polite'});
  const sign=button('签发双人记录',()=>events.dispatch(work.id,'signpair',{revision:work.revision}),
    {'data-pair-sign':true});
  sign.disabled=true;
  const others=pair.people.filter(person=>person.origin!==pair.host);
  const signAction=work.state==='paired'
    ? action(sign)
    : action(p('另一名顾问正在配对办理位确认，配对完成后由该体验位签发。',{class:'hint'}));

  async function inspect() {
    detail.textContent='正在读取同时交流片段…';
    try {
      const together=await get('room/'+work.id+'/pair',{signal:events.signal});
      if(events.signal.aborted) return;
      detail.replaceChildren(heading(4,'同时交流'),
        p('区间 '+together.window.from+'–'+together.window.through+' 秒 · 纳入 '+together.considered+' 条',
          {'data-together-window':true}),
        p(together.sufficient?'满足签发条件':'共同交流样本不足，请延长区间。',
          {class:together.sufficient?'hint':'problem','data-together-ok':String(together.sufficient)}),
        list(together.included.map(row=>item(
          p(row.id+' · '+row.second+' 秒 · '+labels[row.result]),
          p('响应 '+row.response+' ms · 信号 '+row.quality,{class:'hint'})))));
      sign.disabled=!together.sufficient;
    } catch(error) {
      if(!events.signal.aborted) detail.textContent=error.message;
    }
  }

  const save=(member,from,through)=>events.dispatch(work.id,'pairwindow',
    {revision:work.revision,member,from,through});

  const rows=pair.people.map((person,index)=>item(
    heading(3,person.directionTitle+' · '+person.deviceTitle),
    p('来自 '+person.originTitle,{class:'hint'}),
    p('各自试听 '+person.from+'–'+person.through+' 秒',{'data-range':person.device}),
    action(button('恢复完整区间',()=>save(index,0,pair.range),{class:'secondary',
      'data-pair-window':person.device})),
  ));

  host.replaceChildren(heading(3,'双人双语字幕',{'data-pair':pair.id}),
    p('配对时间 '+pair.at,{class:'hint'}),
    p('同时交流 '+pair.together.from+'–'+pair.together.through+' 秒',{'data-together':true}),
    list(rows),
    ...(work.pair.host===work.id&&others.length
      ? [p('另一方样机由 '+others.map(person=>person.originTitle).join('、')+
        ' 原地保留；配对取消后各自继续原单人任务。',{class:'hint'})]
      : work.pair.host!==work.id
        ? [p('配对在 '+pair.hostTitle+' 办理，本体验位样机保留到配对结束。',{class:'hint'})]
        : []),
    action(button('查看同时交流',inspect,{'data-pair-sample':true}),
      ...(work.state==='paired'
        ? [button('归还两台样机',()=>events.dispatch(work.id,'paircancel',{revision:work.revision}),
          {class:'secondary','data-pair-cancel':true})]
        : [])),
    detail,signAction);
}
