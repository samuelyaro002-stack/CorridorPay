/**
 * Where payment records are kept. With an Upstash Redis database (REST API, no extra library) they
 * survive restarts; without one, they live in memory, which is fine for tests and dry runs.
 * Records are keyed by the swap transaction hash, so adding the same payment twice does nothing.
 */
const KEY = "corridorpay:records";
const byDate = (a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0);

export function memoryStore({ max = 2000 } = {}) {
  const m = new Map();
  return {
    persistent: false,
    async add(id, rec) { if (m.has(id)) return false; if (m.size >= max) throw new Error("The record is full."); m.set(id, rec); return true; },
    async list() { return [...m.values()].sort(byDate); },
  };
}

export function createStore({ url, token, fetchImpl = fetch, max = 2000 } = {}) {
  if (!url || !token) return memoryStore({ max });
  const cmd = async (args) => {
    const r = await fetchImpl(url, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(args), signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`Record store error: ${j.error ?? "HTTP " + r.status}`);
    return j.result;
  };
  return {
    persistent: true,
    async add(id, rec) {
      if ((await cmd(["HLEN", KEY])) >= max) throw new Error("The record is full.");
      return (await cmd(["HSETNX", KEY, id, JSON.stringify(rec)])) === 1;
    },
    async list() { return (await cmd(["HVALS", KEY])).map((s) => JSON.parse(s)).sort(byDate); },
  };
}
