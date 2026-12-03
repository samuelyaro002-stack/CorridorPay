/**
 * The CorridorPay desk: an HTTP service that pays contributors in cNGN on behalf of
 * Self-verified agents. Order on POST /api/payout:
 *   1. Self Agent ID check (unverified agents never even see a price),
 *   2. x402 payment of the service fee,
 *   3. policy limits (per payout, and per human per day),
 *   4. the payout itself.
 * Everything that touches the network is injected, so the logic is testable offline.
 */
import express from "express";
import { validatePayout } from "./payout-lib.mjs";
import { mountRelay } from "./relay.mjs";
import { memoryStore } from "./store.mjs";

export function createDeskApp({ auth, payment, executor, policy, deskWallet, tag, live = false, recent = [], relayFetch = fetch, store = memoryStore(), verifyRecord = null }) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1); // behind Render's proxy, so rate limits see the real client address
  // The public status endpoints are read-only, so the demo page on GitHub Pages may read them.
  app.use((req, res, next) => { if (req.method === "GET") res.set("Access-Control-Allow-Origin", "*"); next(); });
  app.use(express.json({ limit: "4kb", verify: (req, _res, buf) => { req.rawBody = buf.toString("utf8"); } }));

  mountRelay(app, { fetchImpl: relayFetch });

  const info = () => ({
    name: "CorridorPay desk",
    what: "Pays contributors in cNGN (via Textile FX) for Self-verified agents. USD₮ to cNGN on Celo mainnet.",
    mode: live ? "live" : "dry-run (quotes only, nothing is spent)",
    wallet: deskWallet,
    attributionTag: tag,
    policy: policy.describe(),
    how: {
      endpoint: "POST /api/payout",
      body: { to: "0x… recipient wallet on Celo", usdt: "amount in USDT, e.g. 4" },
      identity: "Sign the request with a Self Agent ID (x-self-agent-address, x-self-agent-signature, x-self-agent-timestamp). Unverified agents get 401/403.",
      payment: "x402 service fee in USD₮ on Celo (eip155:42220).",
    },
  });
  app.get("/", (_req, res) => res.json(info()));
  app.get("/health", (_req, res) => res.json({ ok: true, mode: live ? "live" : "dry-run" }));
  app.get("/api/receipts", (_req, res) => res.json(recent.slice(-20)));

  // Public record of payments. The pay page can add its own payment, but only after it is checked against the chain.
  app.get("/api/records", async (_req, res) => {
    try { res.json(await store.list()); } catch { res.status(503).json({ error: "The record is not available right now." }); }
  });
  const recHits = new Map();
  app.use("/api/records", (req, res, next) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
    next();
  });
  app.options("/api/records", (_req, res) => res.sendStatus(204));
  app.post("/api/records", async (req, res) => {
    if (!verifyRecord) return res.status(404).json({ error: "Adding to the record is not enabled here." });
    const now = Date.now(), hits = (recHits.get(req.ip) ?? []).filter((t) => now - t < 60_000);
    hits.push(now); recHits.set(req.ip, hits); if (recHits.size > 5000) recHits.clear();
    if (hits.length > 10) return res.status(429).json({ error: "Too many requests. Wait a minute." });
    try {
      const rec = await verifyRecord(req.body);
      const added = await store.add(rec.tx.swap.hash.toLowerCase(), rec);
      res.json({ ok: true, added, record: rec });
    } catch (e) {
      res.status(e.status ?? 502).json({ error: e.status ? e.message : "Could not check the payment right now. Try again in a minute." });
    }
  });

  let busy = false;
  app.post("/api/payout", auth, payment, async (req, res) => {
    const agent = req.agent;
    if (!agent) return res.status(401).json({ error: "Self Agent ID verification is required." });
    const humanId = agent.nullifier?.toString();
    let parsed;
    try {
      parsed = validatePayout({ to: req.body?.to, usdt: req.body?.usdt, max: policy.perPayoutMaxUsdt, agent: deskWallet });
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    const usdt = Number(req.body.usdt);
    const verdict = policy.check(humanId, usdt);
    if (!verdict.ok) return res.status(verdict.status).json({ error: verdict.error });
    if (busy) return res.status(429).json({ error: "The desk is finishing another payout. Try again in a minute." });
    busy = true;
    try {
      const result = await executor.run({ to: parsed.recipient, usdt, live });
      if (result.mode === "live") {
        policy.record(humanId, usdt);
        const entry = { at: new Date().toISOString(), via: "desk", caller: { agentId: String(agent.agentId), address: agent.address }, ...result };
        recent.push(entry);
        if (result.tx?.swap?.hash) await store.add(result.tx.swap.hash.toLowerCase(), entry).catch((e) => console.error("record not saved:", e.message));
      }
      res.json({ ok: true, caller: { agentId: String(agent.agentId), address: agent.address }, ...result });
    } catch (e) {
      // 5xx means x402 does not settle, so the caller is not charged for a payout that did not happen.
      res.status(502).json({ error: `Payout failed: ${e.message}` });
    } finally {
      busy = false;
    }
  });

  return app;
}
