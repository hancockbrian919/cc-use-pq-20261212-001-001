import {heading,item,list,p} from './dom.js';
import {outcomes} from './samples.js';

function rows(entries) {
  return list(entries.map(row=>item(
    p(row.id+' · '+row.second+' 秒 · '+outcomes[row.result??row.left]),
    p('响应 '+row.response+' ms · 信号 '+row.quality,{class:'hint'}))));
}

export function showDual(host,record) {
  const participants=record.participants.map(person=>{
    const summary=person.summary??{};
    const rate=summary.successRate??person.successRate;
    const median=summary.medianLatency??person.medianLatency;
    return item(
      heading(4,person.directionTitle+' · '+person.deviceName),
      p('来自 '+person.originTitle,{class:'hint'}),
      p('固件 '+person.firmware+' · 序列号 '+person.serial),
      p('各自试听 '+person.from+' 至 '+person.through+' 秒'),
      p('有效比例 '+(rate===null||rate===undefined?'无':rate+'%')+
        ' · 中位响应 '+(median===null||median===undefined?'无':median+' ms'),{class:'hint'}),
      ...(summary.included?.length?[rows(summary.included)]:[]),
    );
  });
  const together=record.together;
  host.replaceChildren(
    heading(3,'双人同时交流',{'data-dual':record.code}),
    p('共同区间 '+together.window.from+' 至 '+together.window.through+' 秒'),
    p('共同纳入 '+together.considered+' 条 · 覆盖 '+together.coverage+'%'),
    p('双方有效比例 '+(together.successRate===null?'无':together.successRate+'%')+
      ' · 有效响应中位数 '+(together.medianLatency===null?'无':together.medianLatency+' ms')),
    heading(4,'双方各自试听'),list(participants),
    heading(4,'同时交流片段'),rows(together.included),
  );
}
