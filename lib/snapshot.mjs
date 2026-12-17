import { randomBytes } from 'node:crypto';
import rollup from '../page/rollup.js';
import { choices, queryFor, readLedger, totals } from './usage.mjs';

const PAGE = 500; // Magpie's largest request page
const MAX_PAGES = 100; // avoid a full ledger scan for unusually large histories
const media = new Set(['generate_content', 'transcriptions', 'translations', 'speech']);
const probes = new Set(['probe', 'mcp', 'search']);
const purposes = new Map([
  ['auto_review','guardian'], ['guardian_review','guardian'],
  ['memgen','memory_consolidation'], ['memory','memory_consolidation'],
  ['thread_title_reconsideration','thread_title'], ['title_generation','thread_title'], ['title','thread_title'],
  ['pull_request_message','commit_message'], ['commit_pull_request_message','commit_message'],
  ['thread_spawn','collab_spawn'], ['agent_job','collab_spawn'],
  ['ambient_suggestion_safety','ambient_suggestions'],
  ['agent_summary_inferred','agent_summary'], ['auto_mode_check_inferred','auto_mode_check'],
]);

// Use the gateway's price per row. A failed attempt handed on to a retry
// contributes its own tokens and price but is not a second request.
function contribution(r) {
  const canceled = r.canceled || (r.status === 499 && (r.err_type === 'agent_canceled' || r.err === 'the agent canceled the request'));
  const failed = !canceled && (r.status >= 400 || !!r.err);
  const retried = !r.handed_on && !failed && !canceled && r.tries > 1;
  const input = r.in || 0, output = r.out || 0;
  const cacheRead = r.cache_read || 0, cacheWrite = r.cache_write || 0;
  const unknown = r.cache_unknown || (!cacheRead && !cacheWrite && ['kiro', 'kiro-plugin'].includes(r.provider));
  const billable = input + output > 0 || (media.has(r.operation) && r.status > 0 && r.status < 400);
  return {
    status: retried ? 'retried' : failed ? 'failed' : '',
    calls: r.handed_on ? 0 : 1, errors: failed && !r.handed_on ? 1 : 0, retried: +retried,
    input, output, cacheRead, cacheWrite, cacheUnknown: unknown ? input + cacheRead + cacheWrite : 0,
    reasoning: r.reasoning || 0, cost: r.priced ? r.cost || 0 : 0, unpriced: !r.priced && billable ? 1 : 0,
  };
}

function grouping(r, status, date, providers) {
  const host = r.host || '';
  const account = r.providerAccount || (host.includes(' as ') ? host.slice(host.lastIndexOf(' as ') + 4) : '');
  const face = providers.get(r.provider);
  return {
    agent: r.agent || '', agentName: r.agentName || r.agent, agentIcon: r.icon,
    provider: r.provider || '', providerName: face?.name || r.providerName || r.provider, providerIcon: face?.icon,
    model: (r.model || '').toLowerCase(), account, callerKey: r.callerKeyId || 'none',
    purpose: r.kind ? 'kind:' + (purposes.get(r.kind) || r.kind) : 'unmarked',
    via: r.source === 'log' ? 'direct' : r.source === 'reported' ? 'reported' : 'through',
    computer: r.computer || 'this', status, date,
  };
}

// Only the local service sees the fields that search checks (including
// session identifiers). Never send the search index to the page.
function terms(r, account) {
  return [r.req, r.model, r.served, r.upstream, r.provider, r.host, r.session, r.effort,
    r.session_provider, r.session_account, r.providerKeyId, r.providerKeyName, account,
    r.callerKeyId, r.callerKeyName, r.session_role && r.subagent, r.session_role && r.parent_agent]
    .filter(Boolean).join('\0').toLowerCase();
}

function matchesTotals(sum, expected) {
  return rollup.metrics.every(key => key === 'cost'
    ? Math.abs((sum.cost || 0) - expected.cost) < 1e-6 * Math.max(1, expected.cost)
    : (sum[key] || 0) === expected[key]);
}

export async function snapshot({ date, from }, read = readLedger, signal) {
  const query = queryFor({ date, from });
  query.set('limit', String(PAGE));
  const first = await read(query, signal);
  const options = choices(first);
  const fallback = { options, mode: 'gateway' };
  const count = first.total;
  if (!Number.isSafeInteger(count) || count < 0 || count > PAGE * MAX_PAGES || !Array.isArray(first.rows)) return fallback;
  const daily = first.bucket === 'day';
  const dates = daily ? (first.series || []).map(d => ({ start: Date.parse(d.time), date: d.time.slice(0, 10) })) : [];
  // Pages are ordered newest first. Use Magpie's own bucket boundaries,
  // including its day-start and DST settings, rather than the browser clock.
  let day = dates.length - 1;
  const providers = new Map((first.providers || []).map(p => [p.id, p]));
  const index = new Map(), sum = {};
  let offset = 0, extra = 0, pages = 0;
  while (offset < count) {
    signal?.throwIfAborted();
    if (++pages > MAX_PAGES) return fallback;
    if (offset) query.set('offset', String(offset + extra));
    const page = offset ? await read(query, signal) : first;
    // New requests at the front can shift later pages. Discard the
    // overlap and verify every total before exposing the snapshot.
    const shift = page.total - count - extra;
    if (page.offset !== offset + extra || !Array.isArray(page.rows) || !Number.isSafeInteger(shift) ||
        shift < 0 || shift >= page.rows.length) return fallback;
    extra += shift;
    for (const r of page.rows.slice(shift)) {
      offset++;
      if (probes.has(r.source) || r.rejected || (!r.provider && r.status >= 400)) continue;
      if (daily) {
        const at = Date.parse(r.t);
        while (day >= 0 && dates[day].start > at) day--;
        if (!Number.isFinite(at) || day < 0 || !Number.isFinite(dates[day].start)) return fallback;
      }
      const contributionOfRow = contribution(r);
      const group = grouping(r, contributionOfRow.status, dates[day]?.date, providers);
      const key = JSON.stringify(group);
      let item = index.get(key);
      if (!item) {
        item = { group, cell: { ...group }, words: new Map() };
        index.set(key, item);
      }
      const text = terms(r, group.account);
      if (!item.words.has(text)) item.words.set(text, {});
      rollup.add(item.words.get(text), contributionOfRow);
      rollup.add(item.cell, contributionOfRow);
      rollup.add(sum, contributionOfRow);
    }
  }
  if (offset !== count || !matchesTotals(sum, totals(first))) return fallback;
  const cells = [...index.values()].map(item => item.cell);
  function search(q) {
    const needle = q.toLowerCase();
    const matches = [];
    for (const { group, words } of index.values()) {
      let result;
      for (const [text, values] of words) {
        if (text.includes(needle)) result = rollup.add(result || { ...group }, values);
      }
      if (result) matches.push(result);
    }
    return matches;
  }
  return { options, mode: 'snapshot', daily, cells, search };
}

// Keep a short-lived search index per open view. The page already has the
// grouped numbers, so ordinary filters continue working after eviction.
export function snapshots(read) {
  const searches = new Map();
  function forget(id) {
    clearTimeout(searches.get(id)?.timer);
    searches.delete(id);
  }
  function remember(id, search) {
    forget(id);
    if (searches.size >= 4) forget(searches.keys().next().value);
    const timer = setTimeout(() => forget(id), 30 * 60_000);
    timer.unref?.();
    searches.set(id, { search, timer });
  }
  return {
    async load(params, signal) {
      const { search, ...data } = await snapshot(params, read, signal);
      signal?.throwIfAborted();
      if (search) {
        data.key = randomBytes(16).toString('hex');
        remember(data.key, search);
      }
      return data;
    },
    find({ key, q }) {
      const entry = searches.get(key);
      if (!entry) throw new Error('expired');
      if (typeof q !== 'string' || !q.trim() || q.length > 256 || q.includes('\0')) throw new Error('filter');
      remember(key, entry.search);
      return { cells: entry.search(q.trim()) };
    },
    clear() { for (const id of searches.keys()) forget(id); },
  };
}
