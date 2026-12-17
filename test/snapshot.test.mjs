import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshot, snapshots } from '../lib/snapshot.mjs';
import { queryFor, readLedger } from '../lib/usage.mjs';
import rollup from '../page/rollup.js';

const range = { from: '2026-12-16', date: '2026-12-17' };
const row = { agent:'code', agentName:'Code', provider:'sub', model:'vendor/M', status:200,
  priced:true, cost:2, in:12, out:4, cache_read:8, t:'2026-12-17T00:15:00+08:00' };
const ledger = {
  bucket:'day', series:[{time:'2026-12-16T00:00:00+08:00'}, {time:'2026-12-17T00:00:00+08:00'}],
  agents:[{id:'code',name:'Code'}], providers:[{id:'sub',name:'Subscription'}, {id:'relay',name:'Relay'}],
  by:{ model:[{id:'vendor/m'},{id:'other'}], callerKey:[{id:'none'}] },
  purposes:['kind:guardian','unmarked'], accounts:[{id:'acct'}], callerKeys:[{id:'key'}],
  total:1, offset:0, rows:[row], calls:1, cost:2, input:12, output:4, cache_read:8,
};

test('one range supplies independent provider, model, agent and combined filters, including search', async () => {
  let reads = 0;
  const cache = snapshots(async q => {
    reads++;
    assert.deepEqual(Object.fromEntries(q), {period:'2026-12-16..2026-12-17',limit:'500'});
    return { ...ledger, total:4, calls:4, cost:15, input:48, output:16, cache_read:32, retried:1, rows:[
      {...row, session:'session-private', req:'raw-request', host:'secret-host'},
      {...row, session:'different-session'},
      {...row, provider:'relay', cost:8, source:'log', providerAccount:'acct', callerKeyId:'key',
        computer:'laptop', kind:'auto_review', tries:2, t:'2026-12-16T22:00:00+08:00'},
      {...row, agent:'other', model:'other', cost:3, source:'reported', t:'2026-12-16T18:00:00+08:00'},
    ] };
  });
  const data = await cache.load({...range, provider:'ignored'});
  assert.equal(data.mode,'snapshot');
  assert.equal(data.cells.length,3);
  const {card:sub} = rollup.select(data,{provider:'sub',model:'vendor/m'});
  assert.equal(sub.cost,4);
  assert.equal(sub.calls,2);
  assert.equal(sub.agents[0].models[0].providerName,'Subscription');
  const {card,options} = rollup.select(data,{provider:'relay',agent:'code',account:'acct',purpose:'kind:guardian',
    callerKey:'key',via:'direct',computer:'others',status:'failed'});
  assert.equal(card.cost,8);
  assert.equal(card.retried,1);
  assert.equal(card.errors,0);
  assert.equal(card.agents[0].models[0].cost,8);
  assert.equal(card.agents[0].models[0].providerName,'Relay');
  assert.deepEqual(card.days,[{date:'2026-12-16',calls:1,cost:8}]);
  assert.deepEqual(options.model.map(m=>m.id),['vendor/m']);
  assert.equal(rollup.select(data,{status:'retried'}).card.calls,1);
  assert.equal(rollup.select(data,{computer:'this',callerKey:'none',via:'through'}).card.calls,2);
  assert.equal(rollup.select(data,{via:'reported',model:'vendor/m'}).card.calls,0);
  assert.equal(rollup.select(data,{model:'vendor/m'}).card.agents[0].models.length,2);
  const match = cache.find({key:data.key,q:' SESSION-PRIVATE '});
  assert.equal(match.cells.length,1);
  assert.equal(match.cells[0].calls,1);
  assert.equal(match.cells[0].cost,2);
  assert.doesNotMatch(JSON.stringify([data,match]), /private|raw-request|session|secret-host|\brows\b/);
  assert.equal(reads,1);
  cache.clear();
  assert.throws(()=>cache.find({key:data.key,q:'query'}),/expired/);
});

test('counts retried requests once and excludes probes, rejections and cancellations from errors', async () => {
  const rows = [
    {...row,status:503,handed_on:true}, {...row,tries:2}, {...row,status:500},
    {...row,status:499,err_type:'agent_canceled'}, {...row,rejected:true},
    {...row,source:'probe'}, {...row,status:502,provider:''},
  ];
  const data = await snapshot(range, async()=>({...ledger, rows, total:rows.length,
    calls:3, cost:8, input:48, output:16, cache_read:32, errors:1, retried:1}));
  assert.equal(data.mode,'snapshot');
  const {card} = rollup.select(data,{status:'failed'});
  assert.deepEqual([card.calls,card.cost,card.input,card.retried,card.errors],[2,6,36,1,1]);
  assert.equal(rollup.select(data,{status:'retried'}).card.cost,2);
});

test('new rows at the front do not double count overlapping pages', async () => {
  const offsets=[];
  const data=await snapshot(range,async q=>{
    const offset=Number(q.get('offset'));
    offsets.push(offset);
    if (!offset) return {...ledger,total:3,rows:[row,row],calls:3,cost:6,input:36,output:12,cache_read:24};
    return {...ledger,total:4,offset,rows:[row,{...row,provider:'relay'}]};
  });
  assert.deepEqual(offsets,[0,2]);
  assert.equal(data.mode,'snapshot');
  assert.equal(rollup.select(data,{provider:'relay'}).card.calls,1);
  assert.equal(rollup.select(data,{}).card.calls,3);
});

test('never cache partial, unsupported, inconsistent or oversized ranges', async () => {
  for(const change of [{total:50001},{total:undefined},{offset:1},{rows:[]},{cost:10},{input:13},
    {cache_read:3},{calls:2},{errors:1},{total:2},{series:[]}]){
    const data=await snapshot(range,async()=>({...ledger,...change}));
    assert.equal(data.mode,'gateway');
    assert.equal(data.cells,undefined);
    assert.equal(data.options.provider[1].name,'Relay');
  }
  const empty = await snapshot(range,async()=>({by:{},total:0,offset:0,rows:[],calls:0}));
  assert.equal(empty.mode,'snapshot');
  assert.equal(rollup.select(empty,{provider:'p'}).card.calls,0);
});

test('changing dates cancels the scan before another page or search index is created', async () => {
  let reads=0;
  const controller=new AbortController();
  const cache=snapshots(async()=>{reads++;controller.abort();return {...ledger,total:2}});
  await assert.rejects(cache.load(range,controller.signal),{name:'AbortError'});
  assert.equal(reads,1);
});

test('a busy gateway gets at most one delayed retry, and timeouts and long cooldowns are distinct', async t=>{
  const query=queryFor(range);
  const calls=[];
  const responses = [
    new Response(null,{status:503,headers:{'Retry-After':'0'}}),
    Response.json({...ledger,period:query.get('period')}),
    new Response(null,{status:429,headers:{'Retry-After':'8'}}),
    new Response(null,{status:504}),
    new Response(null,{status:502}),
  ];
  t.mock.method(globalThis,'fetch',async url=>{calls.push(url.search);return responses.shift()});
  assert.equal((await readLedger(query)).calls,1);
  assert.equal(calls.length,2);
  await assert.rejects(readLedger(query),/rate/);
  await assert.rejects(readLedger(query),/timeout/);
  await assert.rejects(readLedger(query),/gateway/);
  assert.equal(calls.length,5);
});
