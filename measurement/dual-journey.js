import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const candidateDevices=['iris-east','sparrow','iris-west','cobble'];

function counts(record) {
  return record.participants.map(person=>({
    direction:person.direction,device:person.device,serial:person.serial,
    from:person.from,through:person.through,considered:person.considered,
    successRate:person.successRate,medianLatency:person.medianLatency,
  }));
}

export function normalize(record) {
  return {
    kind:record.kind,
    scenario:record.scenario,
    window:record.window,
    together:{window:record.together.window,considered:record.together.considered,
      successRate:record.together.successRate,medianLatency:record.together.medianLatency},
    participants:counts(record),
  };
}

function assertNoOutsider(view) {
  const text=JSON.stringify(view);
  for (const unit of ['loop','cobble']) {
    assert.equal(text.includes('"device":"'+unit+'"'),false,unit+' 采样明细不应出现在候选');
  }
}

export async function dualWalk(page,model,lab,origin,mode) {
  const find=selector=>page.locator(selector);
  const wait=selector=>find(selector).waitFor({state:'visible'});
  const click=selector=>find(selector).click();
  const phase=name=>lab.boundary(name);
  const desk=id=>click('[data-open="'+id+'"]');

  await page.goto(origin);
  await wait('[data-open="north"]');
  await page.waitForLoadState('networkidle');

  if (mode==='first') {
    phase('dual-arrivals');
    await desk('north');
    await wait('[data-fit="iris-east"]');
    await click('[data-device="iris-east"]');
    await wait('[data-trial]');
    await desk('south');
    await wait('[data-fit="sparrow"]');
    await click('[data-device="sparrow"]');
    await wait('[data-trial]');
    assert.equal(model.work('north').state,'held');
    assert.equal(model.work('south').state,'held');
    // 一人晚到：只改了各自试听的开始，不改变双方同时交流的结束。
    const late=model.work('south').revision;
    model.dispatch('south','window','late-start-'+mode,{revision:late,from:5,through:24});
    assert.deepEqual(model.work('south').window,{from:5,through:24});
  } else {
    phase('dual-arrivals');
    await desk('south');
    await wait('[data-fit="sparrow"]');
    await click('[data-device="sparrow"]');
    await wait('[data-trial]');
    await desk('north');
    await wait('[data-fit="iris-east"]');
    await click('[data-device="iris-east"]');
    await wait('[data-trial]');
    assert.equal(model.work('south').state,'held');
    assert.equal(model.work('north').state,'held');
    assert.deepEqual(model.work('south').window,{from:0,through:24});
  }

  await desk('north');
  await wait('[data-dual="north"]');
  phase('dual-candidates');
  await click('[data-dual="north"]');
  await wait('[data-pair-plan="0"]');

  const available=model.dualCandidates('north','captions');
  assertNoOutsider(available);
  assert.equal(available.plans.length>=1,true);
  for (const plan of available.plans) {
    assert.equal(plan.people.length,2);
    assert.notEqual(plan.people[0].direction,plan.people[1].direction);
    assert.equal(Object.hasOwn(plan,'included'),false);
    for (const person of plan.people) {
      assert.equal(candidateDevices.includes(person.device),true);
      assert.equal(Object.hasOwn(person,'response'),false);
      assert.equal(Object.hasOwn(person,'quality'),false);
    }
  }
  assert.equal(await find('[data-role="cobble"]').count(),0);
  assert.equal(await find('[data-role="loop"]').count(),0);

  await click('[data-pair-plan="0"]');
  await wait('[data-pair]');
  const pair=model.work('north').pair;
  phase('dual-confirmed');

  assert.equal(model.work('north').state,'paired');
  assert.equal(pair.people.length,2);
  assert.notEqual(pair.people[0].direction,pair.people[1].direction);
  assert.equal(new Set(pair.people.map(person=>person.device)).size,2);
  assert.equal(pair.together.through>pair.together.from,true);
  assert.equal(model.work('north').device,null);
  for (const person of pair.people) {
    assert.equal(model.inspect(person.device).holder.id,'north');
  }

  // 现场另一名顾问仍能领取未被占用的样机。
  const spare=model.devices('wide','navigation').find(row=>row.id==='iris-west');
  assert.equal(spare.ready,true);
  model.dispatch('wide','choose','spare-pickup-'+mode,{
    revision:model.work('wide').revision,device:'iris-west',scenario:'navigation',
  });
  assert.equal(model.inspect('iris-west').holder.id,'wide');
  model.dispatch('wide','cancel','spare-return-'+mode,{revision:model.work('wide').revision});

  phase('dual-sample');
  await click('[data-pair-sample]');
  await wait('[data-together-window]');
  assert.equal(await find('[data-together-ok]').getAttribute('data-together-ok'),'true');
  const detail=model.pairSample('north');
  assertNoOutsider(detail);
  for (const row of detail.included) {
    assert.equal(candidateDevices.includes(pair.people[0].device),true);
    assert.equal(Object.hasOwn(row,'response'),true);
  }

  phase('dual-sign');
  await click('[data-pair-sign]');
  await wait('[data-archive]');
  await wait('[data-record]');
  assert.equal(model.work('north').state,'idle');
  assert.equal(model.work('south').state,'idle');
  const [download]=await Promise.all([page.waitForEvent('download'),
    page.getByText('下载体验记录').click()]);
  const slip=await readFile(await download.path(),'utf8');
  assert.ok(slip.includes('同时交流'));
  assert.ok(slip.includes('序列号 I-201'));
  assert.ok(slip.includes('序列号 S-102'));
  await page.waitForLoadState('networkidle');

  const rows=lab.rows();
  const window=rows.filter(row=>row.phase==='dual-candidates');
  for (const name of ['cobble','loop']) {
    assert.equal(window.some(row=>JSON.stringify(row).includes('"device":"'+name+'"')),false,name);
  }
  const budget=window.filter(row=>row.path.startsWith('/api/')||row.path.endsWith('.js'))
    .reduce((sum,row)=>sum+row.wire,0);
  assert.equal(rows.some(row=>row.phase==='dual-sample'),true);

  return {
    mode,budget,
    chunks:window.filter(row=>row.category==='script').map(row=>({path:row.path,wire:row.wire})),
    requests:window.map(row=>({path:row.path,phase:row.phase,method:row.method,wire:row.wire,
      status:row.status})),
    record:normalize(model.signed(model.records()[0].code)),
    slip,records:model.records().map(row=>row.code),
    timeline:model.timeline('north').map(row=>row.kind),
  };
}
