import {attempt,ensure,jointAttempt,requireScenario,requireUnit} from './rules.js';
import {bands,compareRuns,jointObservations,observations,pairComparison} from './analysis.js';

export function sign(trial, code, at) {
  const summary=attempt(trial,trial.window);
  ensure(summary.sufficient,409,'insufficient','采样不足，请扩大体验区间',{
    considered:summary.considered,counts:summary.counts,
  });
  const device=requireUnit(trial.device);
  const scenario=requireScenario(trial.scenario);
  return {
    code,desk:trial.id,at,scenario:scenario.id,scenarioTitle:scenario.title,
    device:device.id,deviceName:device.title,serial:device.serial,firmware:device.firmware,
    window:summary.window,summary:{...summary,bands:bands(scenario,summary)},
  };
}

export function signPair(pair, code, at) {
  const scenario=requireScenario(pair.scenario);
  const together=jointAttempt(pair,pair.together);
  ensure(together.sufficient,409,'insufficient','双方同时交流的有效样本不足，请延长共同交流区间',{
    considered:together.considered,counts:together.counts,
  });
  const participants=pair.people.map(person=>{
    const device=requireUnit(person.device);
    const own=observations(scenario,device,{from:person.from,through:person.through});
    return {
      origin:person.origin,originTitle:person.originTitle,direction:person.direction,
      directionTitle:person.directionTitle,device:device.id,deviceName:device.title,
      serial:device.serial,firmware:device.firmware,from:person.from,through:person.through,
      solo:person.solo,summary:{...own,bands:bands(scenario,own)},
    };
  });
  return {
    kind:'dual',code,host:pair.host,at,scenario:scenario.id,scenarioTitle:scenario.title,
    together:{...together,bands:bands(scenario,together)},
    summary:{...together,bands:bands(scenario,together)},
    participants,
  };
}

export function indexRecord(record) {
  if (record.kind==='dual') {
    const {code,host,at,scenario,scenarioTitle,together,participants}=record;
    return {
      code,kind:'dual',desk:host,host,at,scenario,scenarioTitle,window:together.window,
      participants:participants.map(person=>({
        direction:person.direction,directionTitle:person.directionTitle,
        origin:person.origin,originTitle:person.originTitle,
        device:person.device,deviceName:person.deviceName,serial:person.serial,
        firmware:person.firmware,from:person.from,through:person.through,
        considered:person.summary.considered,successRate:person.summary.successRate,
        medianLatency:person.summary.medianLatency,
      })),
    };
  }
  const {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window}=record;
  return {code,desk,at,scenario,scenarioTitle,deviceName,firmware,window};
}

export function compare(left,right) {
  ensure(left.code!==right.code,422,'same_record','请选择不同的试用记录');
  ensure((left.kind==='dual')===(right.kind==='dual'),422,'mixed_record','双人记录只能与双人记录对照');
  const result=left.kind==='dual' ? pairComparison(left,right) : compareRuns(left,right);
  return {left:indexRecord(left),right:indexRecord(right),...result};
}

export function print(record) {
  const format=value=>value===null?'无':String(value);
  if (record.kind==='dual') {
    return [
      '双人双语字幕体验记录',record.code,record.scenarioTitle,'签发 '+record.at,
      '同时交流 '+record.together.window.from+' 至 '+record.together.window.through+' 秒',
      '共同样本 '+record.together.considered,
      '双方有效比例 '+format(record.together.successRate)+'%',
      '有效响应中位数 '+format(record.together.medianLatency)+' ms',
      ...record.participants.flatMap(person=>[
        '',person.directionTitle,person.originTitle,
        person.deviceName+' · 固件 '+person.firmware+' · 序列号 '+person.serial,
        '各自试听 '+person.from+' 至 '+person.through+' 秒',
        '有效比例 '+format(person.summary.successRate)+'%',
        '中位响应 '+format(person.summary.medianLatency)+' ms',
      ]),
      '',
      '同时交流片段',
      ...record.together.included.map(row=>
        [row.id,row.second,row.response,row.quality,row.result].join('\t')),
      '',
    ].join('\n');
  }
  return [
    '穿戴体验记录',record.code,record.scenarioTitle,record.deviceName,
    '固件 '+record.firmware,'序列号 '+record.serial,'签发 '+record.at,
    '采样范围 '+record.window.from+' 至 '+record.window.through+' 秒',
    '总样本 '+record.summary.considered,
    '有效比例 '+format(record.summary.successRate)+'%',
    '中位响应 '+format(record.summary.medianLatency)+' ms',
    '',
    ...record.summary.included.map(row=>[row.id,row.second,row.response,row.quality,row.result].join('\t')),
    '',
  ].join('\n');
}
