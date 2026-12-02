import { test } from "node:test";
import assert from "node:assert/strict";
import { privateKeyToAccount } from "viem/accounts";
import { encodeAbiParameters, encodeEventTopics, pad, parseAbi } from "viem";
import { createExecutor } from "../src/payout-runner.mjs";
import { CNGN, USDT } from "../src/payout-lib.mjs";

const account = privateKeyToAccount("0x" + "11".repeat(32));
const TO = "0x19E7E376E7C213B7E7e7e46cc70A5dD086DAff2A";
const REACTOR = "0x00000000000000000000000000000000000000aa";
const RECEIVED = 7_190_344_889n;
const transferAbi = parseAbi(["event Transfer(address indexed from, address indexed to, uint256 value)"]);
const transferLog = (to, value) => ({
  address: CNGN,
  topics: encodeEventTopics({ abi: transferAbi, eventName: "Transfer", args: { from: REACTOR, to } }),
  data: encodeAbiParameters([{ type: "uint256" }], [value]),
});

function setup({ usdtBalance = 100_000_000n, allowance = 0n, expiresAt = Date.now() + 60_000, takerPays = "5000000", revert } = {}) {
  const calls = [];
  const fetched = [];
  let swapped = false;
  let n = 0;
  const hash = (label) => { calls.push(label); return "0x" + String(++n).padStart(64, "0"); };
  const pub = {
    readContract: async ({ functionName, address }) => {
      if (functionName === "allowance") return allowance;
      if (address === CNGN) return swapped ? RECEIVED : 0n;
      return usdtBalance;
    },
    waitForTransactionReceipt: async ({ hash: h }) => {
      const status = revert && calls[Number(BigInt(h)) - 1] === revert ? "reverted" : "success";
      const isSwap = calls[Number(BigInt(h)) - 1] === "swap";
      if (isSwap) swapped = true;
      return { status, logs: isSwap ? [transferLog(account.address, RECEIVED)] : [] };
    },
  };
  const wallet = {
    sendTransaction: async ({ to }) => hash(to === "0xswap" ? "swap" : "approval"),
    writeContract: async ({ functionName, args }) => {
      const h = hash(functionName);
      if (functionName === "transfer") calls.push({ to: args[0], value: args[1] });
      return h;
    },
  };
  const rfq = {
    status: "quoted", rfqId: "rfq-1", claimToken: "claim-1",
    quote: { takerPays, buyAmount: RECEIVED.toString(), reactor: REACTOR, expiresAt },
    transactions: { approval: { to: "0xapproval", data: "0x01" }, swap: { to: "0xswap", data: "0x02" } },
  };
  const fetchImpl = async (url, opts = {}) => {
    fetched.push(String(url).replace("https://api.textilecredit.com/v2", ""));
    return { status: 200, json: async () => ({ data: rfq }) };
  };
  return { exec: createExecutor({ account, pub, wallet, code: "celo_test", fetchImpl }), calls, fetched };
}

test("dry run asks for a quote, releases it, and sends nothing", async () => {
  const { exec, calls, fetched } = setup();
  const r = await exec.run({ to: TO, usdt: 5, live: false });
  assert.equal(r.mode, "dry-run");
  assert.equal(r.cngnQuoted, "7190.344889");
  assert.deepEqual(calls, []);
  assert.deepEqual(fetched, ["/rfq/request", "/rfq/rfq-1/cancel"]);
});

test("live run goes approve, swap, then transfers exactly the cNGN the swap logged", async () => {
  const { exec, calls, fetched } = setup();
  const r = await exec.run({ to: TO, usdt: 5, live: true });
  assert.equal(r.mode, "live");
  assert.equal(r.cngnPaid, "7190.344889");
  assert.deepEqual(calls.filter((c) => typeof c === "string"), ["approval", "swap", "transfer"]);
  const transfer = calls.find((c) => typeof c === "object");
  assert.equal(transfer.to, TO);
  assert.equal(transfer.value, RECEIVED);
  assert.deepEqual(fetched, ["/rfq/request", "/rfq/rfq-1/submit"]);
  assert.deepEqual(Object.keys(r.tx), ["approval", "swap", "payout"]);
});

test("an existing allowance skips the approval", async () => {
  const { exec, calls } = setup({ allowance: 5_000_000n });
  await exec.run({ to: TO, usdt: 5, live: true });
  assert.deepEqual(calls.filter((c) => typeof c === "string"), ["swap", "transfer"]);
});

test("refuses when the float is too low, before asking Textile for anything", async () => {
  const { exec, calls, fetched } = setup({ usdtBalance: 1_000_000n });
  await assert.rejects(exec.run({ to: TO, usdt: 5, live: true }), /float is too low/);
  assert.deepEqual(calls, []);
  assert.deepEqual(fetched, []);
});

test("aborts when the quote costs more than the amount asked for", async () => {
  const { exec, calls } = setup({ takerPays: "6000000" });
  await assert.rejects(exec.run({ to: TO, usdt: 5, live: true }), /takerPays is higher/);
  assert.deepEqual(calls, []);
});

test("does not swap with an expired quote", async () => {
  const { exec, calls } = setup({ expiresAt: Date.now() - 1000 });
  await assert.rejects(exec.run({ to: TO, usdt: 5, live: true }), /expired/);
  assert.ok(!calls.includes("swap"));
});

test("a reverted swap stops the run before any payout", async () => {
  const { exec, calls } = setup({ revert: "swap" });
  await assert.rejects(exec.run({ to: TO, usdt: 5, live: true }), /reverted/);
  assert.ok(!calls.includes("transfer"));
});
