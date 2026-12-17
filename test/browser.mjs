import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {startServer} from '../lib/server.mjs';
const {chromium} = createRequire(import.meta.url)(process.env.DAY_CARD_PLAYWRIGHT || 'playwright-core');
const date='2026-12-17';
const agents=[{id:'codex',name:'Codex',calls:2,cost:1.2},{id:'claude',name:'Claude Code',calls:1,cost:3.7}];
const menu={agents,providers:[{id:'openai',name:'OpenAI'},{id:'relay',name:'Example API'}],accounts:[{id:'acct',name:'Test account'}],callerKeys:[{id:'k',name:'Key A'}],computers:[{id:'this'},{id:'laptop',name:'Laptop'}],purposes:['unmarked','kind:review']};
const seen=[];
let fail=false, useSnapshot=false;
const gateway=createServer((req,res)=>{
  const url=new URL(req.url,'http://localhost/');
  if(url.pathname!=='/v1/magpie/usage/requests') return res.writeHead(404).end();
  const p=Object.fromEntries(url.searchParams);seen.push(p);
  const empty = p.q==='missing';
  const calls=empty?0:p.retried?1:p.agent==='codex'?2:3;
  const cost = calls * (p.provider === 'relay' ? 2.3 : 0.6);
  const providerGroups = [{id:'openai',calls,cost:calls*0.6},{id:'relay',calls,cost:calls*2.3}];
  const data={...menu,period:p.period,calls,errors:0,retried:p.retried?1:0,cost,input:1234,output:600,cache_read:10000,
    by:{agent:empty?[]:agents.map(a=>a.id===p.agent?{...a,cost,calls}:a),
      provider:providerGroups,modelAt:providerGroups.map(g=>({...g,id:g.id+'/gpt-test'})),
      model:[{id:'gpt-test'}],callerKey:[{id:'none'}]},rows:[{session:'never sent'}]};
  if(useSnapshot){
    const first={agent:'codex',agentName:'Codex',model:'gpt-test',status:200,provider:'openai',priced:true,cost:0.6,
      t:p.period.slice(-10)+'T10:00:00Z',session:'never sent'};
    Object.assign(data,{total:3,offset:0,calls:3,input:0,output:0,cache_read:0,cost:4.9,rows:[
      first,{...first,provider:'relay',providerAccount:'acct',session:'local-session',cost:2.3},
      {...first,agent:'claude',agentName:'Claude Code',cost:2},
    ]});
  }
  const send=()=>fail?res.writeHead(503,{'Retry-After':'0'}).end():res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(data));
  if(p.q==='slow')setTimeout(send,450);else send();
});
await new Promise(resolve=>gateway.listen(0,'127.0.0.1',resolve));
process.env.MAGPIE_ADDR='127.0.0.1:'+gateway.address().port;
const service=await startServer({port:0});
const base='http://127.0.0.1:'+service.port+'/';
const parent=createServer(async(req,res)=>{
  if(req.url==='/favicon.ico')return res.writeHead(204).end();
  if(req.url==='/')return res.writeHead(200,{'Content-Type':'text/html'}).end('<iframe sandbox="allow-scripts" style="border:none;width:100%;height:95vh" src="/index.html"></iframe>');
  if(req.url==='/_magpie/bridge.js')return res.writeHead(200,{'Content-Type':'text/javascript'}).end('window.magpie={ready:Promise.resolve({lang:"zh"}),options:{get:async()=>({})},service:"'+base+'"}');
  if(['/index.html','/boot.js'].includes(req.url))return res.writeHead(200,{'Content-Type':req.url.endsWith('js')?'text/javascript':'text/html'}).end(await readFile(new URL('../page'+req.url,import.meta.url)));
  res.writeHead(404).end();
});
await new Promise(resolve=>parent.listen(0,'127.0.0.1',resolve));
let browser;
try {
  const home=await fetch(base,{headers:{Origin:'null'}});
  assert.equal(home.headers.get('access-control-allow-origin'),null);
  assert.equal((await fetch(base+'api/usage',{method:'POST'})).status,401);
  assert.equal((await fetch(base+'api/usage',{method:'POST',headers:{Origin:'https://example.org'}})).status,403);
  assert.equal((await fetch(base+'lib/server.mjs')).status,404);
  browser=await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',headless:true});
  const page=await browser.newPage({viewport:{width:990,height:860}});
  page.setDefaultTimeout(6500);
  await page.clock.install();
  const errors=[], posts=[];
  page.on('request',r=>{if(r.method()==='POST' && r.url()===base+'api/usage') posts.push(r.postDataJSON())});
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,250))});
  await page.addInitScript(({date,agents})=>{
    if(parent!==window){
      const draw=CanvasRenderingContext2D.prototype.fillText;
      window.printed=[];
      CanvasRenderingContext2D.prototype.fillText=function(s,...args){if(this.canvas.id==='card')window.printed.push(s);return draw.call(this,s,...args)};
      return;
    }
    window.shared=[];
    window.reads=0;
    addEventListener('message',async event=>{
      const m=event.data;if(m?.magpie!==1)return;
      let result={};
      if(m.method==='hello')result={lang:'zh',tokens:{},dark:false};
      if(m.method==='read'){
        window.reads++;
        const p=m.params.params;
        result={date:p.date||date,today:date,from:p.from==='all'?'2026-01-01':p.from||p.date||date,agents,calls:3,input:21000,output:1600,cost:4.9,days:[{date,calls:3,tokens:22600,cost:4.9}],icons:{}};
      }
      if(m.method.startsWith('image.'))window.shared.push([m.method,m.params.png.type,m.params.png.size]);
      event.source.postMessage({magpie:1,id:m.id,result},'*');
    });
  },{date,agents});
  await page.goto('http://127.0.0.1:'+parent.address().port+'/');
  const frame=page.frameLocator('iframe');
  const el=id=>frame.locator('#'+id);
  const ready=()=>frame.locator('#save:enabled').waitFor();
  const pick=async(field,value)=>{await el('filter-'+field).selectOption(value);await ready()};
  await ready();
  assert.equal(await el('status').textContent(),'');
  assert.equal(seen.length,0,'no request scan before the first use of filters');
  await el('filters').click();
  await pick('agent','codex');await pick('account','acct');await pick('status','retried');
  assert.equal(await el('filter-count').textContent(),'3');
  assert.ok(seen.some(p=>p.agent==='codex'&&p.account==='acct'&&p.retried==='1'));
  for (const [provider,name,cost,other] of [['openai','OpenAI','$0.60','Example API'],['relay','Example API','$2.30','OpenAI']]) {
    await el('card').evaluate(()=>{ window.printed=[]; });
    await pick('provider',provider);
    const printed = await el('card').evaluate(()=>window.printed);
    assert.ok(printed.includes('GPT-TEST · '+name));
    assert.ok(!printed.includes('GPT-TEST · '+other));
    assert.equal(printed.filter(part=>part===cost).length,3,'total, agent and model must all reflect the provider');
  }
  const beforeRepeat=seen.length;
  await pick('provider','openai');await pick('provider','relay');
  assert.equal(seen.length,beforeRepeat,'fallback reuses exact filter combinations');
  assert.match(await el('filter-cache').textContent(),/网关查询/);
  if(process.env.DAY_CARD_SCREENSHOT)await page.screenshot({path:process.env.DAY_CARD_SCREENSHOT});
  await el('filter-q').fill('slow');await el('filter-q').press('Enter');
  await el('filter-q').fill('missing');await ready();
  assert.match(await el('status').textContent(),/没有符合/);
  await el('filter-clear').click();await ready();
  assert.equal(await el('filter-status').inputValue(),'');
  assert.equal(await el('filter-count').isVisible(),false);
  await pick('model','gpt-test');await pick('via','direct');
  await el('filter-via').press('Escape');
  await frame.locator('[data-span=week]').click();await ready();
  assert.ok(seen.some(p=>p.period==='2026-12-11..2026-12-17'&&p.via==='direct'&&p.model==='gpt-test'));
  await el('prev').click();await ready();
  assert.ok(seen.some(p=>p.period==='2026-12-04..2026-12-10'&&p.via==='direct'));
  await el('save').click();await ready();await el('copy').click();await frame.locator('#copy:enabled').waitFor();
  await page.waitForFunction(()=>window.shared.length===2);
  assert.equal(await page.evaluate(()=>shared.filter(([,type,size])=>type==='image/png'&&size>1000).length),2);
  assert.ok(await el('card').evaluate(()=>printed.includes('已筛选')&&!printed.includes('Test account')));
  await page.setViewportSize({width:375,height:740});await el('filters').click();
  assert.ok(await el('filter-pop').evaluate(el=>el.getBoundingClientRect().right<=innerWidth&&el.getBoundingClientRect().left>=0));
  const beforeError=seen.length;
  fail=true;await el('filter-status').selectOption('failed');await el('retry').waitFor();
  assert.equal(seen.length,beforeError+2,'stop after one retry');
  assert.match(await el('status').textContent(),/网关正忙/);
  assert.ok(await el('save').isDisabled());assert.ok(await el('main').isHidden());
  fail=false;await el('filter-clear').click();await ready();
  assert.ok(await el('main').isVisible());
  useSnapshot=true;
  await page.setViewportSize({width:990,height:860});
  await frame.locator('[data-span=day]').click();await ready();
  assert.equal(seen.at(-1).period,'2026-12-10..2026-12-10');
  await el('today').click();await ready();
  assert.equal(seen.at(-1).period,'2026-12-17..2026-12-17');
  const count=seen.length, httpCount=posts.length, reads=await page.evaluate(()=>window.reads);
  assert.equal(seen.at(-1).limit,'500');
  assert.match(await el('filter-cache').textContent(),/本地筛选/);
  // Even a fully offline gateway should have no impact on this range now.
  fail=true;
  await pick('agent','codex');
  for (const [provider,name,cost,other] of [['openai','OpenAI','$0.60','Example API'],['relay','Example API','$2.30','OpenAI']]) {
    await el('card').evaluate(()=>{window.printed=[]});
    await pick('provider',provider);
    const printed=await el('card').evaluate(()=>window.printed);
    assert.ok(printed.includes('GPT-TEST · '+name));
    assert.ok(!printed.includes('GPT-TEST · '+other));
    assert.equal(printed.filter(s=>s===cost).length,3);
  }
  await pick('model','gpt-test');await pick('account','acct');
  await el('filter-clear').click();await ready();
  await el('filters').click();await el('filters').click();await ready();
  await page.clock.fastForward(61_000);
  assert.equal(posts.length,httpCount,'normal filters, clearing, reopening the panel and waiting do not fetch');
  await el('filter-q').fill('local-session');await ready();
  assert.equal(posts.length,httpCount+1);
  assert.equal(posts.at(-1).operation,'search');
  await pick('provider','openai');
  assert.match(await el('status').textContent(),/没有符合/);
  await pick('provider','relay');
  assert.equal(await el('status').textContent(),'');
  assert.equal(posts.length,httpCount+1,'changes to other filters reuse a keyword result');
  assert.equal(seen.length,count,'keyword search never hits the gateway');
  assert.equal(await page.evaluate(()=>window.reads),reads,'never reread usage:day on filter changes');
  fail=false;
  await el('filter-clear').click();await ready();
  await pick('provider','relay');
  await el('refresh').click();await ready();
  assert.equal(seen.length,count+1);
  assert.equal(await el('filter-provider').inputValue(),'relay');
  await frame.locator('[data-span=month]').click();await ready();
  assert.equal(seen.at(-1).period,'2026-11-18..2026-12-17');
  await frame.locator('[data-span=all]').click();await ready();
  assert.equal(seen.at(-1).period,'2026-01-01..2026-12-17');
  assert.equal(seen.length,count+3);
  const returning=page.waitForResponse(r=>r.url()===base+'api/usage'&&r.request().method()==='POST');
  await page.evaluate(()=>{
    const send=visible=>document.querySelector('iframe').contentWindow.postMessage({magpie:1,event:'visibility',data:{visible}},'*');
    send(true);send(false);send(true);send(true);
  });
  await returning;
  await ready();
  assert.equal(seen.length,count+4,'refresh once after returning to a hidden Magpie frame');
  fail=true;await el('refresh').click();await el('retry').waitFor();
  assert.ok(await el('save').isDisabled());
  fail=false;await el('retry').click();await ready();
  assert.equal(await el('status').textContent(),'');
  assert.deepEqual(errors,[]);
  console.log('PASS sandboxed page, local filters, search, no polling, reload, all spans, fallback, PNG and recovery');
} catch(err){console.error('Requests received by fixture:',seen.length);throw err}
finally {await browser?.close();parent.close();await service.close();gateway.close()}
