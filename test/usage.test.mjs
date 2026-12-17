import test from 'node:test';
import assert from 'node:assert/strict';
import { usage, queryFor, gatewayURL } from '../lib/usage.mjs';
import '../page/view.js';

const range = { from:'2026-12-11', date:'2026-12-17' };
const agents = [{id:'code', name:'Code', cost:2, calls:1}, {id:'other', name:'Other', calls:10, cost:55}];
const example = { calls: 1, cost: 2, input: 10, output: 6, cache_read: 40, cache_write: 10, cache_unknown: 10,
  bucket: 'day', series: [{time:'2026-12-17T00:00:00+08:00', calls:1, cost:2}],
  by:{ agent:agents, modelAt:[{id:'p/vendor/m',cost:2}, {id:'different/no',cost:100}], model:[{id:'vendor/m'}] },
  rows:[{session:'private-session'}], agents, providers:[{id:'p',name:'P'}], accounts:[{id:'me', name:'Private account'}],
  callerKeys:[{id:'k',name:'Private key'}], purposes:['kind:review'] };

test('maps a calendar span and every request filter, ignoring unexpected gateway parameters', () => {
  const query = queryFor({...range, agent:'a', provider:'p', account:'a+b@example.org', purpose:'kind:review', computer:'this', callerKey:'none', via:'direct', status:'failed', q:' foo & bar ', cursor:'start', limit:999});
  assert.deepEqual(Object.fromEntries(query), { period:'2026-12-11..2026-12-17', limit:'1', agent:'a', provider:'p', account:'a+b@example.org', purpose:'kind:review', computer:'this', callerKey:'none', via:'direct', failed:'1', q:'foo & bar' });
  assert.equal(queryFor({date:range.date,status:'retried'}).get('retried'),'1');
  assert.throws(() => queryFor({ ...range, date:'2026-11-31' }));
  assert.throws(() => queryFor({ ...range, via:'unknown' }));
  assert.throws(() => gatewayURL('https://example.org'));
  assert.equal(gatewayURL('0.0.0.0:1234').hostname,'127.0.0.1');
});

test('uses filtered totals when the gateway offers unfiltered alternatives, and keeps private choices off the receipt', async () => {
  const {options,card} = await usage({...range,agent:'code',model:'vendor/m',provider:'p'},async()=>example);
  assert.equal(options.agent.length,2);
  assert.deepEqual(card.agents.map(a=>a.id),['code']);
  assert.deepEqual(card.agents[0].models.map(m=>[m.model,m.cost]),[['vendor/m',2]]);
  assert.doesNotMatch(JSON.stringify(card), /Private|private-session|different/);
  assert.equal(DayView.tokensOf(card),66);
  assert.equal(DayView.hitRate(card),0.8);
  const receipt = DayView.card({...range,...card},'zh',{span:'week'});
  assert.equal(receipt.tagline,'已筛选');
  assert.equal(receipt.stats.find(x=>x.label==='活跃天数').value,'1 / 7');
  assert.equal(receipt.stats.some(x=>x.label==='连续使用'),false);
});

test('uses all request totals and keeps model shares separate for different agents', async () => {
  const {card} = await usage({...range,via:'reported'},async q=>{
    assert.equal(q.get('via'),'reported');
    const a = q.get('agent');
    return a ? {by:{modelAt:[{id:'p/vendor/'+a, cost:1}]}} : {...example, calls:3500, cost:57};
  });
  assert.equal(card.calls,3500);
  assert.deepEqual(card.agents.map(a=>a.models[0].model),['vendor/other','vendor/code']);
});

test('empty result never borrows an unselected group or historical totals', async () => {
  const {card} = await usage({...range,agent:'missing'},async()=>({...example,calls:0,cost:0,series:[]}));
  assert.deepEqual(card.agents,[]);
  const view = DayView.card({...range,...card},'zh');
  assert.equal(view.empty,'没有符合条件的请求');
  assert.equal(view.total,'$0.00');
  assert.equal(view.stats.length,1);
});

test('without picks only return available choices, never raw requests',async()=>{
  const data = await usage({...range,optionsOnly:true},async()=>example);
  assert.equal(data.options.callerKey[0].name,'Private key');
  assert.doesNotMatch(JSON.stringify(data),/private-session|"card"/);
});
