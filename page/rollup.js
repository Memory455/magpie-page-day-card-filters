// Pure arithmetic shared with the plugin host. Inputs are grouped numeric
// contributions, never request records. The page has no persistent storage.
(() => {
  const metrics = ['calls', 'errors', 'retried', 'input', 'output', 'cacheRead', 'cacheWrite',
    'cacheUnknown', 'reasoning', 'cost', 'unpriced'];
  function add(to, from) {
    for (const key of metrics) to[key] = (to[key] || 0) + from[key];
    return to;
  }
  function matches(group, picks) {
    for (const [key, value] of picks) {
      if (key === 'computer' && value === 'others') {
        if (group.computer === 'this') return false;
      } else if (key === 'status' && value === 'failed') {
        if (!group.status) return false; // includes a successful retry
      } else if (group[key] !== value) return false;
    }
    return true;
  }

  function select(snapshot, filters) {
    const { cells, options, daily } = snapshot;
    const picks = Object.entries(filters).filter(([key, value]) => value && key !== 'q' && key !== 'model');
    const agentMap = new Map(), days = new Map(), models = new Set();
    const card = { filtered: true, daily, agents: [], days: [], moreAgents: 0 };
    for (const key of metrics) card[key] = 0;
    for (const g of cells) {
      if (!matches(g, picks)) continue;
      models.add(g.model);
      if (filters.model && g.model !== filters.model) continue;
      add(card, g);
      let a = agentMap.get(g.agent);
      if (!a) {
        a = { id: g.agent, name: g.agentName, icon: g.agentIcon, models: new Map() };
        agentMap.set(g.agent, a);
      }
      add(a, g);
      const ref = g.provider + '/' + g.model;
      if (!a.models.has(ref)) a.models.set(ref, {
        model: g.model, provider: g.provider, providerName: g.providerName, icon: g.providerIcon,
      });
      add(a.models.get(ref), g);
      if (daily && g.date && g.calls) {
        if (!days.has(g.date)) days.set(g.date, { date: g.date, calls: 0, cost: 0 });
        const d = days.get(g.date);
        d.calls += g.calls;
        d.cost += g.cost;
      }
    }
    for (const a of agentMap.values()) card.agents.push({ ...a, models: [...a.models.values()] });
    card.days = [...days.values()].sort((a,b) => a.date.localeCompare(b.date));
    return { card, options: { ...options, model: options.model.filter(m => models.has(m.id)) } };
  }

  const api = { add, select, metrics };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.DayRollup = api;
})();
