import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium} from 'playwright-core';
import {experience} from '../desk/service.js';
import {http} from '../desk/http.js';
import {phases,stability,standard,trace,waterfall} from './trace.js';
import {walk} from './journey.js';
import {dualWalk} from './dual-journey.js';
import {markdown} from './report.js';

const manifest=JSON.parse(await readFile('dist/manifest.json','utf8'));
const browser=await chromium.launch({args:['--no-sandbox','--disable-dev-shm-usage']});
const featureStages={
  room:'open',trial:'claim',samples:'sample',archive:'signature',comparison:'comparison',timeline:'timeline', 'unit-index':'inventory','unit-detail':'inspection',
  dual:'dual-candidates','dual-detail':'dual-archive',
};
const requests={
  '/api/room/north':'open',
  '/api/room/north/devices':'open',
  '/api/room/north/sample':'sample',
  '/api/records':'signature',
  '/api/record/north-4':'signature',
  '/api/compare':'comparison',
  '/api/room/north/timeline':'timeline',
  '/api/units':'inventory',
  '/api/unit/iris-east':'inspection',
};

function phasesAreCorrect(variant,rows) {
  assert.deepEqual(rows.filter(row=>row.phase==='entry'&&row.path.startsWith('/api/')).map(row=>row.path),['/api/rooms']);
  for(const [path,phase] of Object.entries(requests)) {
    const first=rows.find(row=>row.path===path);
    assert.equal(first?.phase,phase,path);
    assert.equal(first?.status,200,path);
  }
  if(variant==='split') {
    for(const [feature,phase] of Object.entries(featureStages)) {
      const file=manifest.split.find(item=>item.sources.includes('screen/'+feature+'.js'));
      assert.ok(file?.url.startsWith('chunks/'),feature);
      if(phase==='dual-candidates'||phase==='dual-confirmed'||phase==='dual-archive') continue;
      assert.equal(rows.find(row=>row.path==='/'+file.url)?.phase,phase,feature);
    }
  }
}

async function visit(variant) {
  let tick=0;
  const model=experience(':memory:',()=>new Date(Date.UTC(2026,11,12,9,0,tick++)));
  const server=http(model,resolve('dist',variant));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:standard.viewport,isMobile:true,hasTouch:true,acceptDownloads:true});
  try {
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const lab=await trace(context,page,origin);
    const result=await walk(page,model,lab,origin);
    phasesAreCorrect(variant,result.requests);
    assert.deepEqual(errors,[]);
    for(const metrics of [result.initial,result.end]) assert.equal(metrics.display.viewport,metrics.display.content);
    const layout=stability(result.end.display.layout);
    assert.ok(layout<=.1,'累积布局偏移 '+layout);
    return {buckets:phases(result.requests),waterfall:waterfall(result.requests),layout,
      initial:result.initial,runtime:result.end.values,outcome:result.result};
  } finally {
    await context.close();
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    model.close();
  }
}

async function dualVisit(variant,mode) {
  let tick=0;
  const model=experience(':memory:',()=>new Date(Date.UTC(2026,11,12,10,0,tick++)));
  const server=http(model,resolve('dist',variant));
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const origin='http://127.0.0.1:'+server.address().port;
  const context=await browser.newContext({viewport:standard.viewport,isMobile:true,hasTouch:true,acceptDownloads:true});
  try {
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    const lab=await trace(context,page,origin);
    const result=await dualWalk(page,model,lab,origin,mode);
    assert.deepEqual(errors,[]);
    const {buckets,waterfall:flow}=tracePhases(result);
    if(variant==='split') assert.ok(result.budget<=15000,'双人候选到确认实传 '+result.budget+' 字节');
    console.log('dual-budget',variant,mode,result.budget,JSON.stringify(result.requests));
    return {...result,buckets,waterfall:flow};
  } finally {
    await context.close();
    await new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
    model.close();
  }
}

function tracePhases(result) {
  const buckets={};
  for (const row of result.requests) {
    const category=row.path.startsWith('/api/')?'api':row.path.endsWith('.js')?'script':'other';
    const cell=buckets[category]??={wire:0,count:0};
    cell.wire+=row.wire;
    cell.count++;
  }
  return {buckets,waterfall:waterfall(result.requests)};
}
try {
  const single=await visit('single');
  const split=await visit('split');
  assert.deepEqual(split.outcome,single.outcome);
  assert.ok(split.buckets.entry.script.wire<single.buckets.entry.script.wire*.7);
  const dual={};
  for(const variant of ['single','split']) {
    dual[variant]={};
    for(const mode of ['first','together']) {
      dual[variant][mode]=await dualVisit(variant,mode);
    }
  }
  for(const mode of ['first','together']) {
    assert.deepEqual(dual.split[mode].record,dual.single[mode].record,mode);
  }
  assert.deepEqual(dual.split.first.record.participants.map(row=>row.from),[0,5]);
  const report={chromium:browser.version(),standard,single,split,dual};
  const folder=resolve(process.env.BENCH_REPORT||'dist/report');
  await mkdir(folder,{recursive:true});
  await writeFile(resolve(folder,'traffic.json'),JSON.stringify(report,null,2)+'\n');
  await writeFile(resolve(folder,'comparison.md'),markdown(report));
  for(const [variant,value] of Object.entries({single,split})) {
    console.log(variant,JSON.stringify({startup:value.buckets.entry,phases:value.buckets,layout:value.layout,
      comparison:value.outcome.comparison.rates,records:value.outcome.records.length,requests:value.waterfall.length}));
  }
  console.log('双人候选到确认实传',JSON.stringify({single:Object.fromEntries(
    Object.entries(dual.single).map(([mode,value])=>[mode,value.budget])),split:Object.fromEntries(
    Object.entries(dual.split).map(([mode,value])=>[mode,value.budget]))}));
  console.log('分阶段流量、真实领用冲突、丢失回执、双记录对照均通过');
} finally {
  await browser.close();
}
