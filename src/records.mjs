/**
 * Checks a payment made through the pay page against the chain before it is added to the public
 * record, so nobody can add a payment that did not happen. The caller supplies only transaction hashes;
 * every number in the stored record is read from Celo.
 */
import { parseEventLogs } from "viem";
import { verifyTx } from "@celo/attribution-tags";
import { CNGN, USDT, cngnReceivedFromLogs } from "./payout-lib.mjs";
import { formatUnits } from "viem";

const HASH = /^0x[0-9a-fA-F]{64}$/;
const TRANSFER = [{ type: "event", name: "Transfer", inputs: [{ name: "from", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "value", type: "uint256" }] }];
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const fail = (m, status = 400) => Object.assign(new Error(m), { status });
export const MAX_PAYOUTS = 25;

export function createRecordVerifier({ pub, tag, verify = verifyTx }) {
  const receipt = async (hash, what) => {
    const r = await pub.getTransactionReceipt({ hash }).catch(() => null);
    if (!r) throw fail(`Could not find the ${what} transaction on Celo yet. Wait a minute and try again.`);
    if (r.status !== "success") throw fail(`The ${what} transaction failed onchain.`);
    return r;
  };
  const tagged = async (hash) => !!(await verify({ client: pub, hash }).catch(() => null))?.codes?.includes(tag);

  return async function verifyRecord(body) {
    const swap = body?.swap, approval = body?.approval ?? undefined, payoutHashes = body?.payouts;
    if (!HASH.test(swap ?? "")) throw fail("Give the swap transaction hash.");
    if (approval !== undefined && !HASH.test(approval)) throw fail("The approval hash is not valid.");
    if (!Array.isArray(payoutHashes) || payoutHashes.length < 1 || payoutHashes.length > MAX_PAYOUTS || !payoutHashes.every((h) => HASH.test(h)))
      throw fail(`Give between 1 and ${MAX_PAYOUTS} payout transaction hashes.`);
    const all = [swap, ...payoutHashes].map((h) => h.toLowerCase());
    if (new Set(all).size !== all.length) throw fail("Each transaction hash can appear only once.");

    const sw = await receipt(swap, "swap");
    const payer = sw.from;
    const received = cngnReceivedFromLogs(sw.logs, payer);
    if (received <= 0n) throw fail("The swap did not deliver cNGN to the paying wallet.");
    const spent = parseEventLogs({ abi: TRANSFER, eventName: "Transfer", logs: sw.logs })
      .filter((l) => same(l.address, USDT) && same(l.args.from, payer)).reduce((t, l) => t + l.args.value, 0n);
    if (spent <= 0n) throw fail("The swap did not spend USD₮ from the paying wallet.");

    const payouts = [];
    for (const hash of payoutHashes) {
      const r = await receipt(hash, "payout");
      if (!same(r.from, payer) || !same(r.to, CNGN)) throw fail("A payout is not a cNGN transfer from the paying wallet.");
      const t = parseEventLogs({ abi: TRANSFER, eventName: "Transfer", logs: r.logs }).filter((l) => same(l.address, CNGN) && same(l.args.from, payer));
      if (t.length !== 1) throw fail("A payout must be exactly one cNGN transfer.");
      if (same(t[0].args.to, payer)) throw fail("A payout cannot go back to the paying wallet.");
      payouts.push({ to: t[0].args.to, value: t[0].args.value, hash });
    }
    const paid = payouts.reduce((s, p) => s + p.value, 0n);
    if (paid > received) throw fail("The payouts add up to more than the swap delivered.");

    const proofs = { swap: { hash: swap, tagged: await tagged(swap), celoscan: `https://celoscan.io/tx/${swap}` } };
    if (!proofs.swap.tagged) throw fail("The swap does not carry the CorridorPay attribution tag.");
    if (approval) proofs.approval = { hash: approval, tagged: await tagged(approval), celoscan: `https://celoscan.io/tx/${approval}` };
    const rows = [];
    for (const p of payouts) {
      const ok = await tagged(p.hash);
      if (!ok) throw fail("A payout does not carry the CorridorPay attribution tag.");
      rows.push({ to: p.to, cngn: formatUnits(p.value, 6), hash: p.hash, tagged: true, celoscan: `https://celoscan.io/tx/${p.hash}` });
    }
    const block = await pub.getBlock({ blockNumber: sw.blockNumber }).catch(() => null);
    const at = block ? new Date(Number(block.timestamp) * 1000).toISOString() : new Date().toISOString();
    const single = rows.length === 1;
    const tx = single ? { ...(proofs.approval ? { approval: proofs.approval } : {}), swap: proofs.swap, payout: { hash: rows[0].hash, tagged: true, celoscan: rows[0].celoscan } } : { ...(proofs.approval ? { approval: proofs.approval } : {}), swap: proofs.swap };
    return { at, via: "web", source: "pay-page", verified: true, payer, recipient: single ? rows[0].to : `${rows.length} recipients`, tag, usdtSpent: formatUnits(spent, 6), cngnPaid: formatUnits(paid, 6), tx, payouts: rows };
  };
}
