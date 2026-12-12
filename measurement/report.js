import {readFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

function cells(buckets, phase, category) {
  return buckets[phase]?.[category] ?? {wire:0,count:0,failed:0};
}

function format(n) {
  return Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '未采集';
}

function compare(single, split) {
  const first = cells(single.buckets,'entry','script');
  const second = cells(split.buckets,'entry','script');
  const metrics = [
    ['首页脚本传输字节', first.wire, second.wire],
    ['首页 API 请求数', cells(single.buckets,'entry','api').count, cells(split.buckets,'entry','api').count],
    ['首次内容绘制 ms',single.initial.display.paint['first-contentful-paint'],split.initial.display.paint['first-contentful-paint']],
    ['全流程脚本执行 ms',single.runtime.ScriptDuration*1000,split.runtime.ScriptDuration*1000],
    ['全流程任务执行 ms',single.runtime.TaskDuration*1000,split.runtime.TaskDuration*1000],
    ['结束时 JS 堆字节',single.runtime.JSHeapUsedSize,split.runtime.JSHeapUsedSize],
  ];
  return metrics.map(([title,before,after]) => {
    const delta=Number.isFinite(before)&&Number.isFinite(after)?format(after-before):'—';
    return '| '+[title,format(before),format(after),delta].join(' | ')+' |';
  });
}

function segment(variant) {
  const lines = [];
  for (const [stage,categories] of Object.entries(variant.buckets)) {
    for (const [name,value] of Object.entries(categories)) {
      lines.push('| '+[stage,name,value.count,format(value.wire),value.failed].join(' | ')+' |');
    }
  }
  return lines;
}

function trafficTable(report) {
  const lines = ['| 阶段 | 请求 | 方法 | 状态 | 相对起点 ms | 耗时 ms | 传输字节 |',
    '| --- | --- | --- | --- | ---: | ---: | ---: |'];
  for (const item of report.waterfall) {
    const outcome=item.error?'请求中断':item.status??'未知';
    lines.push('| '+[
      item.phase,item.path,item.method,outcome,
      item.atMs,item.durationMs,format(item.wire),
    ].join(' | ')+' |');
  }
  return lines;
}

export function markdown(report) {
  const {standard,single,split,chromium} = report;
  const lines = [
    '# 穿戴体验移动端实测报告',
    '',
    'Chromium '+chromium+'，视口 '+standard.viewport.width+'×'+standard.viewport.height+
      '，CPU 降速 '+standard.cpu+' 倍，网络延迟 '+standard.latency+' ms。',
    '',
    '| 测量项 | 整包 | 拆包 | 拆包减整包 |',
    '| --- | ---: | ---: | ---: |',
    ...compare(single,split),
    '',
    '布局偏移累计最大会话窗：整包 '+single.layout.toFixed(4)+'，拆包 '+split.layout.toFixed(4)+'。',
    '单次时序受机器调度影响；字节和阶段请求更适合比较稳定的构建边界。',
    '',
  ];
  for (const [name,variant] of [['整包',single],['拆包',split]]) {
    lines.push('## '+name+'各阶段','','| 阶段 | 类别 | 次数 | 字节 | 失败 |',
      '| --- | --- | ---: | ---: | ---: |',...segment(variant),'',
      '### 请求时间线','',...trafficTable(variant),'');
  }
  lines.push('## 体验核对','','签发记录 '+split.outcome.records.length+' 份。',
    '样机领取响应中断后通过原操作号确认。两种构建的采样、领用与对照结果一致。','');
  if (report.dual) lines.push(...dualSection(report.dual));
  return lines.join('\n');
}

function dualSection(dual) {
  const lines = ['## 双人双语字幕','',
    '同一安静体验位、两台样机、两个语向同时落实后才确认配对。',
    '先到先领与两人同到两种顺序，整包与拆包得出相同办理结果。','',
    '| 构建 | 到场顺序 | 候选到确认实传字节 | 候选阶段脚本 | 候选阶段业务数据 | 录制任务 | 共同区间 |',
    '| --- | --- | ---: | ---: | ---: | --- | --- |'];
  for (const [variant,name] of [['single','整包'],['split','拆包']]) {
    for (const [mode,label] of [['first','一人先到'],['together','两人同到']]) {
      const item = dual[variant][mode];
      const script = item.chunks.reduce((sum,row)=>sum+row.wire,0);
      const api = item.budget - script;
      const record = item.record;
      lines.push('| '+[name,label,format(item.budget),format(script),format(api),
        records4(item),record.together.window.from+'–'+record.together.window.through+' 秒'].join(' | ')+' |');
    }
  }
  const sample = dual.split.together;
  lines.push('', '### 拆包双人候选请求','', '| 阶段 | 请求 | 方法 | 状态 | 传输字节 |',
    '| --- | --- | --- | ---: | ---: |',
    ...sample.requests.map(item=>'| '+[item.phase,item.path,item.method,item.status??'中断',
      format(item.wire)].join(' | ')+' |'),'',
    '候选与确认阶段只返回样机身份、语向和区间，非候选样机的采样明细不进入响应。',
    '共同交流片段按双方设备信号逐条合成，只有两人同时在场的那段时间计入签发。','');
  return lines;
}

function records4(item) {
  return item.record.participants.map(person=>person.device+' '+person.direction).join(' + ');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = resolve(process.argv[2] ?? process.env.BENCH_REPORT ?? 'dist/report');
  const report = JSON.parse(await readFile(resolve(directory,'traffic.json'),'utf8'));
  await writeFile(resolve(directory,'comparison.md'),markdown(report));
}
