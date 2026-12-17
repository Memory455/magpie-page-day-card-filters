// Magpie computes totals over the entire result even when limit=1. Keep
// the single sample row, sessions and other metadata out of the response.
const fields = ['agent', 'provider', 'model', 'account', 'purpose', 'callerKey', 'computer', 'q'];
const validDate = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;

export function gatewayURL(addr = process.env.MAGPIE_ADDR || '127.0.0.1:3425') {
  const local = addr.replace(/^(0\.0\.0\.0|\[::\]|localhost)?:/, '127.0.0.1:');
  const url = new URL(local.includes('://') ? local : 'http://' + local);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('gateway');
  return new URL('/v1/magpie/usage/requests', url);
}

export function queryFor(params) {
  const { date, from = date } = params;
  if (!validDate(date) || !validDate(from) || from > date) throw new Error('range');
  const query = new URLSearchParams({ period: from + '..' + date, limit: '1' });
  for (const key of fields) {
    const val = params[key];
    if (val == null || val === '') continue;
    if (typeof val !== 'string' || val.length > 512) throw new Error('filter');
    if (val.trim()) query.set(key, key === 'q' ? val.trim() : val);
  }
  if (params.status) {
    if (!['failed','retried'].includes(params.status)) throw new Error('status');
    query.set(params.status, '1');
  }
  if (params.via) {
    if (!['through', 'direct', 'reported'].includes(params.via)) throw new Error('source');
    query.set('via', params.via);
  }
  return query;
}

export async function readLedger(query, signal) {
  const url = gatewayURL();
  url.search = query.toString();
  const response = await fetch(url, { signal, redirect: 'error', headers: { Accept: 'application/json' } });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('gateway');
  }
  const ledger = await response.json();
  if (ledger?.period !== query.get('period') || !Number.isFinite(ledger.calls) || !ledger.by) throw new Error('ledger');
  return ledger;
}

function totals(t) {
  return { calls: t.calls || 0, errors: t.errors || 0, retried: t.retried || 0, input: t.input || 0,
    output: t.output || 0, cacheRead: t.cache_read || 0, cacheWrite: t.cache_write || 0,
    cacheUnknown: t.cache_unknown || 0, reasoning: t.reasoning || 0, cost: t.cost || 0, unpriced: t.unpriced || 0 };
}

function choices(ledger) {
  const named = (values) => (values || []).filter(x => x.id).map(({id, name}) => ({ id, name: name || id }));
  const keys = named(ledger.callerKeys);
  if (ledger.by.callerKey?.some(x => x.id === 'none')) keys.push({ id: 'none' });
  return { agent: named(ledger.agents), provider: named(ledger.providers), model: named(ledger.by.model),
    account: named(ledger.accounts), callerKey: keys, computer: named(ledger.computers),
    purpose: (ledger.purposes || []).map(id => ({ id })) };
}

// by.agent excludes the agent condition, and by.modelAt drops both model
// and provider when both were selected. Only use these groups when scoped.
function modelsFor(ledger, query) {
  const provider = query.get('provider'), model = query.get('model');
  if (provider && model) {
    const face = ledger.providers?.find(p => p.id === provider);
    return [{ provider, model, icon: face?.icon, ...totals(ledger) }];
  }
  return (ledger.by.modelAt || []).map(row => {
    const slash = row.id.indexOf('/');
    return { provider: row.id.slice(0, slash), model: row.id.slice(slash + 1), icon: row.icon, ...totals(row) };
  });
}

export async function usage(params, read = readLedger, signal) {
  const query = queryFor(params);
  const data = await read(query, signal);
  const options = choices(data);
  if (params.optionsOnly) return { options };
  const picked = query.get('agent');
  const groups = (data.by.agent || []).filter(a => !picked || a.id === picked).sort((a, b) => b.cost - a.cost);
  const agents = [];
  // The receipt draws eight agents. Read just their model shares, serially
  // so one card never fills the gateway's query queue.
  for (const a of groups.slice(0, 8)) {
    let models = [];
    if (groups.length === 1) models = modelsFor(data, query);
    else if (a.id) {
      const one = new URLSearchParams(query);
      one.set('agent', a.id);
      models = modelsFor(await read(one, signal), one);
    }
    agents.push({ id: a.id, name: a.name, icon: a.icon, ...totals(a), models });
  }
  const daily = data.bucket === 'day';
  const days = daily ? (data.series || []).filter(d => d.calls > 0).map(d => ({ date: d.time.slice(0, 10), calls: d.calls, cost: d.cost })) : [];
  return { options, card: { ...totals(data), agents, days, daily, moreAgents: groups.length - agents.length, filtered: true } };
}
