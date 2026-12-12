import {availableScenarios,suggestions} from '../devices/catalog.js';
import {
  adjust,attempt,choose,ensure,requireDesk,requireHeld,requirePaired,requireScenario,
  requireUnit,versionIs,
} from '../trials/rules.js';
import {compare,indexRecord,print,sign,signPair} from '../trials/records.js';
import {bands,jointObservations} from '../trials/analysis.js';
import {adjustPair,candidateView,publicPair,validatePair} from '../trials/pairing.js';
import {openStore} from './store.js';
import {deviceIndex,unitOverview} from '../devices/inspection.js';

const actions=new Set(['choose','window','cancel','sign','pair','pairwindow','paircancel','signpair']);

function clear(trial) {
  return {...trial,state:'idle',scenario:null,device:null,window:null,pair:null,restore:null};
}

function restore(row,snapshot) {
  return {...row,state:snapshot.state,scenario:snapshot.scenario,device:snapshot.device,
    window:snapshot.window,pair:null,restore:null,revision:row.revision+1};
}

function pairId(plan) {
  return [plan.host,...plan.people.map(person=>person.device+':'+person.direction)].join('|');
}

export function experience(path,clock=()=>new Date()) {
  const store=openStore(path);

  function occupied(except) {
    const used=new Set();
    for (const row of store.all()) {
      if (row.id===except) continue;
      if (row.state==='held'&&row.device) used.add(row.device);
      if (row.state==='paired'&&row.pair) {
        for (const person of row.pair.people) used.add(person.device);
      }
    }
    return used;
  }
  function rooms() {
    return store.all().map(({id,state,revision,lastCode})=>{
      const desk=requireDesk(id);
      return {id,title:desk.title,state,revision,lastCode};
    });
  }
  function work(id) {
    const {history,restore:snapshot,...row}=store.group(id);
    const desk=requireDesk(id);
    return {...row,desk:desk.title,scenarios:availableScenarios(desk)};
  }
  function devices(id,scenario) {
    return suggestions(requireDesk(id),requireScenario(scenario),occupied(id));
  }
  function sample(id,input) {
    const row=store.group(id);
    const result=attempt(row,input);
    return {...result,bands:bands(requireScenario(row.scenario),result),revision:row.revision};
  }
  function dualCandidates(id,scenario) {
    requireDesk(id);
    return candidateView(store.all(),requireScenario(scenario),id);
  }
  function pairSample(id) {
    const row=store.group(id);
    ensure(row.pair&&['paired','waiting'].includes(row.state),409,'idle','当前没有双人试用');
    const scenario=requireScenario(row.pair.scenario);
    const [left,right]=row.pair.people;
    const result=jointObservations(scenario,requireUnit(left.device),requireUnit(right.device),
      row.pair.together);
    return {...result,bands:bands(scenario,result),revision:row.revision};
  }
  function pairMembers(id) {
    return store.all().filter(row=>(row.state==='paired'||row.state==='waiting')&&
      row.pair?.id===id);
  }
  function startPair(trial,input) {
    const plan=validatePair(store.all(),trial.id,input);
    const at=clock().toISOString();
    const pair={...plan,id:pairId(plan),at};
    const shown=publicPair(pair);
    const rows=store.all();
    const guests=rows.filter(row=>row.state==='held'&&row.id!==trial.id&&
      plan.people.some(person=>person.origin===row.id&&person.device===row.device))
      .map(row=>({id:row.id,value:{...row,state:'waiting',device:null,window:null,
        pair:shown,restore:{state:row.state,scenario:row.scenario,device:row.device,
          window:row.window},revision:row.revision+1}}));
    const next={...trial,state:'paired',device:null,window:null,pair:shown,
      restore:{state:trial.state,scenario:trial.scenario,device:trial.device,
        window:trial.window}};
    return {next,guests};
  }
  function updatePairWindow(trial,input) {
    requirePaired(trial);
    ensure(trial.pair.host===trial.id,409,'host','请在配对办理的体验位调整区间');
    const adjusted=adjustPair(trial.pair,input);
    const pair={...adjusted,scenarioTitle:requireScenario(adjusted.scenario).title};
    const shown=publicPair(pair);
    const guests=pairMembers(trial.pair.id).filter(row=>row.id!==trial.id)
      .map(row=>({id:row.id,value:{...row,pair:shown,revision:row.revision+1}}));
    return {next:{...trial,pair:shown},guests};
  }
  function cancelPair(trial) {
    ensure(trial.pair&&['paired','waiting'].includes(trial.state),409,'idle','当前没有双人试用');
    const members=pairMembers(trial.pair.id);
    const guests=members.filter(row=>row.id!==trial.id)
      .map(row=>({id:row.id,value:restore(row,row.restore)}));
    return {next:restore(trial,trial.restore),guests};
  }
  function signPaired(trial) {
    requirePaired(trial);
    ensure(trial.pair.host===trial.id,409,'host','请在配对办理的体验位签发');
    const at=clock().toISOString();
    const document=signPair(trial.pair,trial.pair.host+'-'+(trial.revision+1),at);
    const guests=pairMembers(trial.pair.id).filter(row=>row.id!==trial.id)
      .map(row=>({id:row.id,value:{...clear(row),lastCode:document.code,revision:row.revision+1}}));
    return {next:{...clear(trial),lastCode:document.code},document,guests};
  }
  function dispatch(id,kind,key,input) {
    ensure(actions.has(kind),404,'action','没有该办理动作');
    return store.mutate(id,kind,key,input,trial=>{
      versionIs(trial,input.revision);
      const at=clock().toISOString();
      let next;
      let document;
      let guests=[];
      if (kind==='choose') next=choose(trial,input,occupied(id));
      else if (kind==='window') next=adjust(trial,input);
      else if (kind==='cancel') {
        requireHeld(trial);
        next=clear(trial);
      } else if (kind==='pair') {
        ({next,guests}=startPair(trial,input));
      } else if (kind==='pairwindow') {
        ({next,guests}=updatePairWindow(trial,input));
      } else if (kind==='paircancel') {
        ({next,guests}=cancelPair(trial));
      } else if (kind==='signpair') {
        const result=signPaired(trial);
        next=result.next;
        document=result.document;
        guests=result.guests;
      } else {
        document=sign(trial,trial.id+'-'+(trial.revision+1),at);
        next={...clear(trial),lastCode:document.code};
      }
      const history=[...trial.history,{kind,at,old:trial.device,device:next.device,
        record:document?.code??null}];
      return {next:{...next,history,revision:trial.revision+1},document,guests};
    });
  }
  function inventory(filter) {
    const result=deviceIndex(unitOverview(store.all()),filter);
    ensure(result,422,'filter','请选择有效的样机状态。');
    return result;
  }
  function inspect(id) {
    requireUnit(id);
    return unitOverview(store.all()).find(row=>row.id===id);
  }
  return {
    rooms,work,devices,sample,dispatch,inventory,inspect,
    dualCandidates,pairSample,
    timeline:id=>store.group(id).history,
    signed:store.signed,
    records:()=>store.records().map(indexRecord),
    comparison:(first,second)=>compare(store.signed(first),store.signed(second)),
    printable:code=>print(store.signed(code)),
    close:store.close,
  };
}
