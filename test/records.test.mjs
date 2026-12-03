import { test } from "node:test";
import assert from "node:assert/strict";
import { encodeAbiParameters, encodeEventTopics, parseAbi } from "viem";
import { createStore, memoryStore } from "../src/store.mjs";
import { createRecordVerifier } from "../src/records.mjs";
import { createDeskApp } from "../src/desk.mjs";
import { CNGN, USDT } from "../src/payout-lib.mjs";

const PAYER = "0x1111111111111111111111111111111111111111";
const R1 = "0x2222222222222222222222222222222222222222";
const R2 = "0x3333333333333333333333333333333333333333";
const REACTOR = "0x00000000000000000000000000000000000000aa";
const TAG = "celo_test";
const h = (n) => "0x" + n.toString(16).padStart(64, "0");
const SWAP = h(1), APPROVAL = h(2), P1 = h(3), P2 = h(4);
const abi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const log = (address, from, to, value) => ({ address, topics: encodeEventTopics({ abi, eventName: "Transfer", args: { from, to } }), data: encodeAbiParameters([{ type: "uint256" }], [value]) });

function chain(overrides = {}) {
  const rx = {
    [SWAP]: { status: "success", from: PAYER, to: REACTOR, blockNumber: 7n, logs: [log(USDT, PAYER, REACTOR, 3_000_000n), log(CNGN, REACTOR, PAYER, 4_300_000_000n)] },
    [P1]: { status: "success", from: PAYER, to: CNGN, logs: [log(CNGN, PAYER, R1, 2_000_000_000n)] },
    [P2]: { status: "success", from: PAYER, to: CNGN, logs: [log(CNGN, PAYER, R2, 2_300_000_000n)] },
    ...overrides.rx,
  };
  const pub = { getTransactionReceipt: async ({ hash }) => { if (!rx[hash]) throw new Error("not found"); return rx[hash]; }, getBlock: async () => ({ timestamp: 1_796_000_000n }) };
  const untagged = new Set(overrides.untagged ?? []);
  const verify = async ({ hash }) => ({ codes: untagged.has(hash) ? [] : [TAG] });
  return createRecordVerifier({ pub, tag: TAG, verify });
}

test("a real two-person payment becomes a record with numbers read from the chain", async () => {
  const rec = await chain()({ swap: SWAP, approval: APPROVAL, payouts: [P1, P2] });
  assert.equal(rec.payer, PAYER);
  assert.equal(rec.usdtSpent, "3");
  assert.equal(rec.cngnPaid, "4300");
  assert.equal(rec.recipient, "2 recipients");
  assert.deepEqual(rec.payouts.map((p) => [p.to, p.cngn]), [[R1, "2000"], [R2, "2300"]]);
  assert.ok(rec.tx.approval && rec.tx.swap && !rec.tx.payout);
  assert.equal(rec.at, new Date(1_796_000_000_000).toISOString());
});

test("a single payment uses the payout key and names the recipient", async () => {
  const rec = await chain()({ swap: SWAP, payouts: [P1] });
  assert.equal(rec.recipient, R1);
  assert.equal(rec.tx.payout.hash, P1);
});

test("refuses payments that do not carry the tag", async () => {
  await assert.rejects(chain({ untagged: [SWAP] })({ swap: SWAP, payouts: [P1] }), /swap does not carry/);
  await assert.rejects(chain({ untagged: [P1] })({ swap: SWAP, payouts: [P1] }), /payout does not carry/);
});

test("refuses payouts from another wallet, to another token, or above what the swap delivered", async () => {
  const other = "0x4444444444444444444444444444444444444444";
  await assert.rejects(chain({ rx: { [P1]: { status: "success", from: other, to: CNGN, logs: [log(CNGN, other, R1, 1n)] } } })({ swap: SWAP, payouts: [P1] }), /not a cNGN transfer from the paying wallet/);
  await assert.rejects(chain({ rx: { [P1]: { status: "success", from: PAYER, to: USDT, logs: [] } } })({ swap: SWAP, payouts: [P1] }), /not a cNGN transfer/);
  await assert.rejects(chain({ rx: { [P1]: { status: "success", from: PAYER, to: CNGN, logs: [log(CNGN, PAYER, R1, 9_000_000_000n)] } } })({ swap: SWAP, payouts: [P1] }), /more than the swap delivered/);
});

test("refuses bad input and missing or failed transactions", async () => {
  await assert.rejects(chain()({ swap: "0x12", payouts: [P1] }), /swap transaction hash/);
  await assert.rejects(chain()({ swap: SWAP, payouts: [] }), /between 1 and 25/);
  await assert.rejects(chain()({ swap: SWAP, payouts: [P1, P1] }), /only once/);
  await assert.rejects(chain()({ swap: h(99), payouts: [P1] }), /Could not find the swap/);
  await assert.rejects(chain({ rx: { [SWAP]: { status: "reverted", from: PAYER, logs: [] } } })({ swap: SWAP, payouts: [P1] }), /failed onchain/);
  await assert.rejects(chain({ rx: { [SWAP]: { status: "success", from: PAYER, logs: [] } } })({ swap: SWAP, payouts: [P1] }), /did not deliver cNGN/);
});

test("memory store ignores a repeat and returns records oldest first", async () => {
  const s = memoryStore();
  assert.equal(await s.add("a", { at: "2026-12-02" }), true);
  assert.equal(await s.add("a", { at: "2026-12-02" }), false);
  await s.add("b", { at: "2026-12-01" });
  assert.deepEqual((await s.list()).map((r) => r.at), ["2026-12-01", "2026-12-02"]);
});

test("database store sends Redis commands with the token and parses the list", async () => {
  const sent = []; const data = new Map();
  const fetchImpl = async (url, opts) => {
    const cmd = JSON.parse(opts.body); sent.push({ url, auth: opts.headers.Authorization, cmd });
    const [op, , id, val] = cmd;
    const result = op === "HLEN" ? data.size : op === "HSETNX" ? (data.has(id) ? 0 : (data.set(id, val), 1)) : [...data.values()];
    return { ok: true, json: async () => ({ result }) };
  };
  const s = createStore({ url: "https://db.example", token: "tok", fetchImpl });
  assert.equal(s.persistent, true);
  assert.equal(await s.add("x", { at: "2026-12-02", n: 1 }), true);
  assert.equal(await s.add("x", { at: "2026-12-02", n: 2 }), false);
  assert.deepEqual(await s.list(), [{ at: "2026-12-02", n: 1 }]);
  assert.equal(sent[0].auth, "Bearer tok");
  assert.equal(createStore({}).persistent, false);
});

test("the desk endpoint adds a checked payment once, and refuses bad ones", async () => {
  const store = memoryStore();
  const app = createDeskApp({ auth: (_q, _s, n) => n(), payment: (_q, _s, n) => n(), executor: {}, policy: { describe: () => ({}), perPayoutMaxUsdt: 10 }, deskWallet: "0x1", tag: TAG, store, verifyRecord: chain() });
  const srv = app.listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (body) => fetch(base + "/api/records", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    const a = await post({ swap: SWAP, payouts: [P1, P2] }); assert.equal(a.status, 200); assert.equal((await a.json()).added, true);
    const b = await post({ swap: SWAP, payouts: [P1, P2] }); assert.equal((await b.json()).added, false);
    const bad = await post({ swap: "nope", payouts: [] }); assert.equal(bad.status, 400);
    const list = await (await fetch(base + "/api/records")).json(); assert.equal(list.length, 1); assert.equal(list[0].cngnPaid, "4300");
    const pre = await fetch(base + "/api/records", { method: "OPTIONS" }); assert.equal(pre.status, 204); assert.equal(pre.headers.get("access-control-allow-origin"), "*");
  } finally { srv.close(); }
});
