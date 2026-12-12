import {
  deskBy,directionBy,fitFor,languageDirections,scenarioBy,units,
} from '../devices/catalog.js';
import {Problem} from './rules.js';

const order=languageDirections.map(row=>row.id);

function fail(status,code,message,details={}) {
  throw new Problem(status,code,message,details);
}

function assign(pair) {
  for (const directions of [order,[...order].reverse()]) {
    if (pair.every((unit,index)=>unit.directions.includes(directions[index]))) {
      return pair.map((unit,index)=>({unit,direction:directions[index]}));
    }
  }
  return null;
}

function intersect(windows) {
  return {
    from:Math.max(...windows.map(window=>window.from)),
    through:Math.min(...windows.map(window=>window.through)),
  };
}

function holderOf(rows,device) {
  return rows.find(row=>row.state==='held'&&row.device===device)??null;
}

function inPair(rows,device) {
  return rows.some(row=>row.state==='paired'&&
    row.pair?.people.some(person=>person.device===device));
}

function sameDevice(left,right) {
  return left.device===right.device;
}

// 双人候选只暴露身份、语向与区间；不含任何样机的采样明细。
export function candidateView(rows,scenario,hostId) {
  const host=deskBy(hostId);
  if (!host) fail(404,'desk','找不到体验位');
  const hostRow=rows.find(row=>row.id===host.id);
  if (!hostRow) fail(404,'desk','找不到体验位');
  const plans=[];
  // 双人必须有两人各自已经领到的样机；未领取的人不构成配对候选。
  if (host.spaces.includes(scenario.space)&&hostRow.state==='held') {
    const enabled=units.filter(unit=>fitFor(host,unit,scenario).ready&&unit.directions.length);
    for (let first=0;first<enabled.length;first++) {
      for (let second=first+1;second<enabled.length;second++) {
        const roles=assign([enabled[first],enabled[second]]);
        if (!roles) continue;
        if (!roles.some(role=>role.unit.id===hostRow.device)) continue;
        const people=roles.map(role=>{
          if (inPair(rows,role.unit.id)) return null;
          const holder=holderOf(rows,role.unit.id);
          if (!holder||holder.scenario!==scenario.id) return null;
          return {
            device:role.unit.id,deviceTitle:role.unit.title,
            direction:role.direction,directionTitle:directionBy(role.direction).title,
            origin:holder.id,originTitle:deskBy(holder.id).title,
            from:holder.window.from,through:holder.window.through,
            solo:{from:holder.window.from,through:holder.window.through},
          };
        });
        if (people.some(person=>!person)) continue;
        if (new Set(people.map(person=>person.origin)).size!==2) continue;
        const together=intersect(people);
        if (together.through<=together.from) continue;
        plans.push({
          id:[host.id,...roles.map(role=>role.unit.id+':'+role.direction)].join('|'),
          host:host.id,hostTitle:host.title,revision:hostRow.revision,
          scenario:scenario.id,scenarioTitle:scenario.title,range:scenario.range,
          people,together,
        });
      }
    }
  }
  return {
    scenario:{id:scenario.id,title:scenario.title,range:scenario.range},
    plans,
  };
}

function windowOf(raw,fallback,scenario) {
  const from=Number.isInteger(raw?.from)?raw.from:fallback.from;
  const through=Number.isInteger(raw?.through)?raw.through:fallback.through;
  if (from<0||through>scenario.range||through<=from) {
    fail(422,'window','采样范围须落在任务范围内，且结束晚于开始');
  }
  return {from,through};
}

function requirePlan(rows,host,scenario,input) {
  const view=candidateView(rows,scenario,host.id);
  const wanted=input.people.map(raw=>raw.device+':'+raw.direction).sort();
  return view.plans.find(plan=>plan.people.length===wanted.length&&
    plan.people.map(person=>person.device+':'+person.direction).sort()
      .every((key,index)=>key===wanted[index]))??null;
}

export function validatePair(rows,hostId,input) {
  const host=deskBy(hostId);
  if (!host) fail(404,'desk','找不到体验位');
  const scenario=scenarioBy(input.scenario);
  if (!scenario) fail(404,'scenario','找不到体验任务');
  if (!scenario.dual) fail(409,'dual','该任务不支持双人同时试用');
  if (!host.spaces.includes(scenario.space)) {
    fail(409,'compatibility','双人双语须在同一个安静体验位办理',{reasons:['场地不支持']});
  }
  const hostRow=rows.find(row=>row.id===host.id);
  if (hostRow.revision!==input.revision) {
    fail(409,'stale','体验版次已变更，请重新读取。',{current:hostRow.revision});
  }
  if (hostRow.state==='paired') fail(409,'pair','该体验位已有双人试用');
  if (!Array.isArray(input.people)||input.people.length!==2) {
    fail(422,'pair','双人试用需要两名试用者');
  }
  const used={device:new Set(),direction:new Set()};
  for (const raw of input.people) {
    const unit=units.find(row=>row.id===raw.device);
    if (!unit) fail(404,'unit','找不到样机');
    const direction=directionBy(raw.direction);
    if (!direction) fail(404,'direction','找不到该语向');
    if (!unit.directions.includes(direction.id)) fail(409,'direction','这台样机不支持该语向');
    const fit=fitFor(host,unit,scenario);
    if (!fit.ready) {
      fail(409,'compatibility','无法在同一个体验位同时试用这两台样机',{reasons:fit.reasons});
    }
    if (used.device.has(unit.id)||used.direction.has(direction.id)) {
      fail(409,'pair','两台样机和两个语向须各不相同');
    }
    used.device.add(unit.id);
    used.direction.add(direction.id);
    if (inPair(rows,unit.id)) fail(409,'pair','该样机正在另一组双人试用');
    const holder=holderOf(rows,unit.id);
    if (holder&&holder.scenario!==scenario.id) fail(409,'pair','该样机已领取其他体验任务');
  }
  const plan=requirePlan(rows,host,scenario,input);
  if (!plan) fail(409,'pair','两台样机与两个语向无法在同一体验位同时落实');
  const people=plan.people.map(person=>{
    const raw=input.people.find(candidate=>sameDevice(candidate,person));
    const window=windowOf(raw,person,scenario);
    return {...person,from:window.from,through:window.through};
  });
  const together=intersect(people);
  if (together.through<=together.from) fail(409,'together','两名试用者没有共同在场的交流时间');
  const guestCount=new Set(people.map(person=>person.origin).filter(id=>id!==host.id)).size;
  if (guestCount>1) fail(409,'pair','两名试用者须在同一个安静体验位会合');
  return {...plan,people,together};
}

export function adjustPair(pair,input) {
  const scenario=scenarioBy(pair.scenario);
  const member=input.member??0;
  if (member!==0&&member!==1) fail(422,'member','请选择试用者');
  const people=pair.people.map((person,index)=>{
    if (index!==member) return person;
    return {...person,...windowOf(input,person,scenario)};
  });
  const together=intersect(people);
  if (together.through<=together.from) fail(409,'together','两名试用者没有共同在场的交流时间');
  return {...pair,people,together};
}

export function publicPair(pair) {
  return {
    id:pair.id,host:pair.host,hostTitle:pair.hostTitle,scenario:pair.scenario,
    scenarioTitle:pair.scenarioTitle,range:pair.range,revision:pair.revision,
    at:pair.at,together:pair.together,
    people:pair.people.map(person=>({
      device:person.device,deviceTitle:person.deviceTitle,direction:person.direction,
      directionTitle:person.directionTitle,origin:person.origin,originTitle:person.originTitle,
      from:person.from,through:person.through,solo:person.solo,
    })),
  };
}
