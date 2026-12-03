/**
 * CorridorPay payment page. Non-custodial: the user's own wallet signs every step.
 *   quote (signed message) -> approve USD₮ -> ONE swap on Textile FX -> cNGN sent to each person.
 * One person and "several people" use the same engine (a single payment is a batch of one).
 * Every transaction goes through viem with the hackathon attribution tag appended.
 */
import { createPublicClient, createWalletClient, custom, formatUnits, getAddress } from "viem";
import { celo } from "viem/chains";
import { verifyTx, withAttribution } from "@celo/attribution-tags";
import { CHAIN_ID, CNGN, TAKER_CONTROL, USDT, assertQuoteWithinBudget, cngnReceivedFromLogs, interpretQuoteResponse, toMs, validatePayout } from "../src/payout-lib.mjs";
import { parseBatch, splitShares } from "../src/batch.mjs";

const TAG = "celo_046f6be4dc48";
const TEXTILE = "https://api.textilecredit.com/v2";
const DESK = "https://corridorpay-desk.onrender.com";
const RELAY = `${DESK}/relay`;
const GUARD_OVER = 100_000_000n; // payments above 100 USD₮ need an extra confirmation
const ERC20 = [
  { type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ name: "a", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "o", type: "address" }, { name: "s", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "s", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "transfer", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "v", type: "uint256" }], outputs: [{ type: "bool" }] },
];
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const fmt = (n, d = 6) => Number(formatUnits(BigInt(n), d)).toLocaleString("en-US", { maximumFractionDigits: 4 });
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const JOB_KEY = "corridorpay.job", KNOWN_KEY = "corridorpay.known", LAST_KEY = "corridorpay.lastwallet", HIST_KEY = "corridorpay.receipts";

let eth, account, pub, wallet, current = null, job = null, busy = false, base = TEXTILE, mode = "one", expired = false, timer;

/** Calls Textile directly; if the browser blocks that, uses the desk relay instead. */
async function textile(path, init) {
  try { return await fetch(base + path, init); }
  catch (e) {
    if (base !== TEXTILE) throw e;
    base = RELAY;
    return await fetch(base + path, init);
  }
}

function say(id, text, kind = "") { const el = $(id); el.textContent = text; el.className = `msg ${kind}`; el.hidden = !text; }
function friendly(e) {
  if (e?.code === 4001 || /user (rejected|denied)|rejected the request/i.test(e?.message ?? "")) return "You rejected the request in your wallet. Nothing was sent.";
  return (e?.shortMessage || e?.message || String(e)).split("\n")[0];
}
function plain(msg) {
  return msg.replace("Give the recipient with --to 0x... (a Celo wallet address).", "Enter a valid Celo wallet address for the recipient.")
    .replace("Give the amount with --usdt 5", "Enter an amount in USD₮, for example 4.").replace(/ Raise it with --max.*$/, "");
}

/* ---------- wallet choice ---------- */
const found = new Map();
window.addEventListener("eip6963:announceProvider", (e) => { const d = e.detail; if (d?.info?.uuid && d.provider) found.set(d.info.uuid, d); });
const askWallets = () => window.dispatchEvent(new Event("eip6963:requestProvider"));
askWallets();
const isBinance = (i) => /binance/i.test(`${i.name} ${i.rdns}`);
const walletId = (i) => i.rdns || i.name;

function walletButton(label, icon, onClick) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "wallet";
  if (icon && /^data:image\//.test(icon)) { const i = document.createElement("img"); i.src = icon; i.alt = ""; i.width = 24; i.height = 24; b.appendChild(i); }
  b.appendChild(document.createTextNode(label));
  b.addEventListener("click", onClick);
  return b;
}

async function chooseWallet() {
  say("walletMsg", "");
  askWallets();
  await sleep(350);
  const last = store.get(LAST_KEY, null);
  const list = [...found.values()].sort((a, b) => (walletId(a.info) === last ? -1 : 0) - (walletId(b.info) === last ? -1 : 0) || Number(isBinance(a.info)) - Number(isBinance(b.info)));
  const picker = $("picker");
  picker.replaceChildren();
  if (!list.length && !window.ethereum) return say("walletMsg", "No wallet found in this browser. Use a browser with a wallet extension (MetaMask, Rabby), or open this page inside your wallet app's built-in browser.", "err");
  const h = document.createElement("p"); h.className = "note small"; h.style.margin = "0 0 8px"; h.textContent = "Choose the wallet to use:";
  picker.appendChild(h);
  for (const { info, provider } of list) {
    const label = info.name + (walletId(info) === last ? " (last used)" : "") + (isBinance(info) ? " (opens its own wallet chooser)" : "");
    picker.appendChild(walletButton(label, info.icon, () => connectWith(provider, walletId(info))));
  }
  if (window.ethereum && !list.some((w) => w.provider === window.ethereum)) picker.appendChild(walletButton("Browser default wallet", null, () => connectWith(window.ethereum, "default")));
  picker.hidden = false; $("connect").hidden = true;
}

async function ensureCelo() {
  try { await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0xa4ec" }] }); }
  catch (e) {
    if (e?.code === 4902 || /unrecognized chain/i.test(e?.message ?? "")) {
      await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0xa4ec", chainName: "Celo", nativeCurrency: { name: "CELO", symbol: "CELO", decimals: 18 }, rpcUrls: ["https://forno.celo.org"], blockExplorerUrls: ["https://celoscan.io"] }] });
    } else throw e;
  }
}

async function refreshBalances() {
  if (!account) return;
  const [u, c, g] = await Promise.all([
    pub.readContract({ address: USDT, abi: ERC20, functionName: "balanceOf", args: [account] }),
    pub.readContract({ address: CNGN, abi: ERC20, functionName: "balanceOf", args: [account] }),
    pub.getBalance({ address: account }),
  ]);
  $("balUsdt").textContent = fmt(u); $("balCngn").textContent = fmt(c); $("balCelo").textContent = fmt(g, 18);
  return { usdt: u, cngn: c, celo: g };
}

async function connectWith(provider, id) {
  say("walletMsg", "");
  eth = provider;
  try {
    const accounts = await eth.request({ method: "eth_requestAccounts" });
    await ensureCelo();
    account = getAddress(accounts[0]);
    pub = createPublicClient({ chain: celo, transport: custom(eth) });
    wallet = createWalletClient({ account, chain: celo, transport: custom(eth) }).extend(withAttribution(TAG));
    store.set(LAST_KEY, id);
    $("picker").hidden = true; $("walletBox").hidden = false; $("who").textContent = short(account); $("form").hidden = false;
    await refreshBalances();
    eth.on?.("accountsChanged", () => location.reload());
    eth.on?.("chainChanged", () => location.reload());
    offerResume();
  } catch (e) { say("walletMsg", friendly(e), "err"); $("picker").hidden = false; }
}

/* ---------- form ---------- */
function setMode(m) {
  mode = m;
  $("tabOne").setAttribute("aria-selected", String(m === "one")); $("tabMany").setAttribute("aria-selected", String(m === "many"));
  $("panelOne").hidden = m !== "one"; $("panelMany").hidden = m !== "many";
  say("formMsg", ""); $("quote").hidden = true;
}

function readLines() {
  if (mode === "one") {
    const v = validatePayout({ to: $("to").value.trim(), usdt: $("amount").value, max: 1e12, agent: account });
    if ([USDT, CNGN].some((t) => t.toLowerCase() === v.recipient.toLowerCase())) throw new Error("That address is a token contract. Sending there would lose the money.");
    return { lines: [{ to: v.recipient, usdt: v.sellAmount, label: "" }], warnings: [] };
  }
  const r = parseBatch($("batchText").value, { payer: account, tokenAddresses: [USDT, CNGN] });
  if (r.errors.length) throw new Error(r.errors.slice(0, 6).map((e) => (e.line ? `Line ${e.line}: ${e.error}` : e.error)).join("\n") + (r.errors.length > 6 ? `\n…and ${r.errors.length - 6} more` : ""));
  if (!r.lines.length) throw new Error("Add at least one line: address, amount, optional name.");
  return r;
}

async function cancelQuote() {
  if (!current) return;
  const { rfq } = current; current = null;
  textile(`/rfq/${rfq.rfqId}/cancel`, { method: "POST", headers: { "X-Rfq-Claim": rfq.claimToken, "Content-Type": "application/json" } }).catch(() => {});
}

async function getQuote(ev) {
  ev?.preventDefault();
  if (busy) return;
  say("formMsg", ""); $("quote").hidden = true; $("progress").hidden = true; $("receipt").hidden = true;
  await cancelQuote();
  let parsed;
  try { parsed = readLines(); } catch (e) { return say("formMsg", plain(e.message), "err"); }
  const { lines, warnings } = parsed;
  const total = lines.reduce((t, l) => t + l.usdt, 0n);
  busy = true; $("getQuote").disabled = true; say("formMsg", "Asking your wallet to sign a free message (no cost, no transaction)…");
  try {
    const bal = await refreshBalances();
    if (bal.usdt < total) throw new Error(`Your wallet has ${fmt(bal.usdt)} USD₮ but this payment needs ${fmt(total)}.`);
    const nonce = `0x${[...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
    const proof = { ...TAKER_CONTROL, message: { taker: account, chainId: BigInt(CHAIN_ID), nonce, issuedAt: BigInt(Date.now()) } };
    const signature = await wallet.signTypedData({ account, ...proof });
    say("formMsg", "Getting a firm price from Textile FX…");
    const res = await textile("/rfq/request", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chainId: CHAIN_ID, sellToken: USDT, buyToken: CNGN, sellAmount: total.toString(), taker: account, takerProof: { nonce, issuedAt: Number(proof.message.issuedAt), signature } }),
    });
    const out = interpretQuoteResponse(res.status, await res.json().catch(() => ({})));
    if (!out.ok) throw new Error(out.message + (res.status === 200 ? " If the amount is large, try a smaller amount or split it into two payments." : ""));
    assertQuoteWithinBudget(out.rfq.quote, total);
    const known = new Set(store.get(KNOWN_KEY, []));
    const codes = await Promise.all(lines.map((l) => pub.getCode({ address: l.to }).catch(() => undefined)));
    current = { rfq: out.rfq, lines: lines.map((l, i) => ({ ...l, isContract: !!codes[i] && codes[i] !== "0x", isNew: !known.has(l.to) })), total, warnings };
    renderQuote();
    say("formMsg", "");
  } catch (e) { say("formMsg", friendly(e), "err"); }
  finally { busy = false; $("getQuote").disabled = false; updatePay(); }
}

function renderQuote() {
  const { rfq, lines, total, warnings } = current; const q = rfq.quote;
  $("qPay").textContent = `${fmt(q.takerPays)} USD₮`;
  $("qGet").textContent = `${fmt(q.buyAmount)} cNGN`;
  $("qRate").textContent = `1 USD₮ ≈ ${(Number(q.buyAmount) / Number(q.takerPays)).toLocaleString("en-US", { maximumFractionDigits: 2 })} cNGN`;
  const ul = $("qList"); ul.replaceChildren();
  lines.forEach((l) => {
    const li = document.createElement("li");
    const est = (BigInt(q.buyAmount) * l.usdt) / total;
    const name = document.createElement("b"); name.textContent = l.label || short(l.to);
    const addr = document.createElement("div"); addr.className = "addr"; addr.textContent = l.to;
    const amt = document.createElement("div"); amt.className = "amt"; amt.textContent = `${fmt(l.usdt)} USD₮ → about ${fmt(est)} cNGN`;
    li.append(name, addr, amt);
    const flags = [l.isContract && "This address is a smart contract or smart wallet. That is fine for a team wallet (for example a Safe) but check it is right.", l.isNew && "First time paying this address from this browser. Check it carefully."].filter(Boolean);
    flags.forEach((f) => { const p = document.createElement("div"); p.className = "flag"; p.textContent = f; li.appendChild(p); });
    ul.appendChild(li);
  });
  const wl = $("qWarn"); wl.textContent = warnings.map((w) => `Line ${w.line}: ${w.warning}`).join(" "); wl.hidden = !warnings.length;
  $("qCount").textContent = lines.length === 1 ? "1 person" : `${lines.length} people`;
  $("qNote").textContent = lines.length === 1 ? "Your wallet will ask you to confirm up to three transactions: approve, swap, send." : `Your wallet will ask you to confirm up to ${lines.length + 2} transactions: approve, one swap, then ${lines.length} sends. Keep this page open until it says Done.`;
  const guard = total > GUARD_OVER; $("guard").hidden = !guard;
  $("guardInput").hidden = !guard || lines.length !== 1; $("guardCheckRow").hidden = !guard || lines.length === 1;
  $("guardInput").value = ""; $("guardCheck").checked = false;
  if (guard && lines.length === 1) $("guardLabel").textContent = `This is a large payment. To confirm the address, type its last 4 characters (${lines[0].to.slice(-4)}).`; else $("guardLabel").textContent = "This is a large payment.";
  $("quote").hidden = false; expired = false;
  startCountdown(toMs(q.expiresAt));
}

function guardOk() {
  if (!current || $("guard").hidden) return true;
  if (current.lines.length === 1) return $("guardInput").value.trim().toLowerCase() === current.lines[0].to.slice(-4).toLowerCase();
  return $("guardCheck").checked;
}
function updatePay() { $("pay").disabled = expired || busy || !guardOk(); }
function startCountdown(expMs) {
  clearInterval(timer);
  const tick = () => {
    const left = Math.max(0, Math.round((expMs - Date.now()) / 1000));
    expired = left <= 0;
    $("qLeft").textContent = left > 0 ? `Price held for ${left}s` : "Price expired. Get a new price.";
    updatePay();
    if (expired) clearInterval(timer);
  };
  tick(); timer = setInterval(tick, 1000);
}

/* ---------- paying ---------- */
function step(name, state, hash, text) {
  const li = $(`s-${name}`); li.dataset.state = state;
  if (text) li.querySelector(".t").textContent = text;
  if (hash) { const a = li.querySelector("a"); a.href = `https://celoscan.io/tx/${hash}`; a.textContent = `${hash.slice(0, 10)}…`; a.hidden = false; }
}
const wait = async (hash) => { const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 }); if (r.status !== "success") throw new Error(`A transaction failed onchain: ${hash}`); return r; };

function renderSendList() {
  const ol = $("sendList"); ol.replaceChildren();
  job.lines.forEach((l, i) => {
    const li = document.createElement("li"); li.id = `send-${i}`; li.dataset.state = l.confirmed ? "done" : "todo";
    const t = document.createElement("span"); t.className = "t"; t.textContent = `${l.label || short(l.to)}: ${fmt(l.cngn ?? 0)} cNGN`;
    const a = document.createElement("a"); a.target = "_blank"; a.rel = "noopener"; a.hidden = !l.hash;
    if (l.hash) { a.href = `https://celoscan.io/tx/${l.hash}`; a.textContent = `${l.hash.slice(0, 10)}…`; }
    li.append(t, a); ol.appendChild(li);
  });
  $("sendHead").hidden = false; ol.hidden = false;
}
function rowState(i, state) { $(`send-${i}`).dataset.state = state; }
function rowHash(i, hash) { const a = $(`send-${i}`).querySelector("a"); a.href = `https://celoscan.io/tx/${hash}`; a.textContent = `${hash.slice(0, 10)}…`; a.hidden = false; }
const saveJob = () => store.set(JOB_KEY, job);

async function pay() {
  if (!current || busy || !guardOk()) return;
  busy = true; updatePay(); clearInterval(timer); $("progress").hidden = false; say("payMsg", ""); $("retry").hidden = true;
  ["approve", "swap"].forEach((s) => { step(s, "todo"); $(`s-${s}`).querySelector("a").hidden = true; });
  $("sendHead").hidden = true; $("sendList").hidden = true; $("sendList").replaceChildren();
  const { rfq, lines } = current; const q = rfq.quote;
  const claim = { "X-Rfq-Claim": rfq.claimToken, "Content-Type": "application/json" };
  let phase = "approve", swapHash = null;
  try {
    await ensureCelo();
    step("approve", "active", null, "Approve USD₮ (confirm in your wallet)");
    const allowance = await pub.readContract({ address: USDT, abi: ERC20, functionName: "allowance", args: [account, q.reactor] });
    let approval = null;
    if (allowance < BigInt(q.takerPays)) {
      if (allowance > 0n) await wait(await wallet.writeContract({ account, address: USDT, abi: ERC20, functionName: "approve", args: [q.reactor, 0n] }));
      const a = rfq.transactions.approval;
      approval = await wallet.sendTransaction({ account, to: a.to, data: a.data, value: 0n });
      step("approve", "active", approval, "Approving…");
      await wait(approval);
      step("approve", "done", approval, "USD₮ approved");
    } else step("approve", "done", null, "Already approved");

    phase = "swap";
    if (Date.now() >= toMs(q.expiresAt)) throw new Error("The price expired before the swap. Nothing was swapped. Get a new price and try again.");
    step("swap", "active", null, "Swap USD₮ to cNGN (confirm in your wallet)");
    const s = rfq.transactions.swap;
    const swap = await wallet.sendTransaction({ account, to: s.to, data: s.data, value: 0n });
    swapHash = swap;
    step("swap", "active", swap, "Swapping…");
    const sr = await wait(swap);
    textile(`/rfq/${rfq.rfqId}/submit`, { method: "POST", headers: claim, body: JSON.stringify({ txHash: swap }) }).catch(() => {});
    const received = cngnReceivedFromLogs(sr.logs, account);
    if (received <= 0n) throw new Error(`The swap confirmed but no cNGN showed in its logs: ${swap}`);
    step("swap", "done", swap, `Swapped: ${fmt(received)} cNGN received`);

    const shares = splitShares(received, lines.map((l) => l.usdt));
    job = { id: rfq.rfqId, payer: account, at: new Date().toISOString(), usdtSpent: q.takerPays, received: received.toString(), approval, swap, done: false,
      lines: lines.map((l, i) => ({ to: l.to, label: l.label, usdt: l.usdt.toString(), cngn: shares[i].toString(), hash: null, confirmed: false })) };
    saveJob(); current = null; $("quote").hidden = true;
    phase = "send";
    renderSendList();
    await sendAll();
  } catch (e) {
    if (phase !== "send") { step(phase, "error"); $("pay").disabled = false; updatePay(); }
    say("payMsg", friendly(e) + (phase === "swap" && swapHash ? ` The swap was sent: check it on Celoscan (https://celoscan.io/tx/${swapHash}) before trying again.` : ""), "err");
    if (job && !job.done && phase === "send") $("retry").hidden = false;
  } finally { busy = false; updatePay(); }
}

/** Sends each person their share. Safe to call again: people already paid are skipped. */
async function sendAll() {
  const remaining = job.lines.filter((l) => !l.confirmed);
  const need = remaining.filter((l) => !l.hash).reduce((t, l) => t + BigInt(l.cngn), 0n);
  const have = await pub.readContract({ address: CNGN, abi: ERC20, functionName: "balanceOf", args: [account] });
  if (have < need) throw new Error(`Your wallet holds ${fmt(have)} cNGN but ${fmt(need)} cNGN is still to be sent.`);
  for (let i = 0; i < job.lines.length; i++) {
    const l = job.lines[i];
    if (l.confirmed) continue;
    rowState(i, "active");
    if (!l.hash) {
      try {
        l.hash = await wallet.writeContract({ account, address: CNGN, abi: ERC20, functionName: "transfer", args: [l.to, BigInt(l.cngn)] });
      } catch (e) { rowState(i, "error"); throw e; }
      saveJob();
    }
    rowHash(i, l.hash);
    try { await wait(l.hash); }
    catch (e) { l.hash = null; saveJob(); rowState(i, "error"); throw e; }
    l.confirmed = true; saveJob(); rowState(i, "done");
  }
  await finish();
}

async function retry() {
  if (busy || !job || job.done) return;
  busy = true; $("retry").hidden = true; say("payMsg", ""); updatePay();
  try { await ensureCelo(); await sendAll(); }
  catch (e) { say("payMsg", friendly(e) + " Your cNGN is safe in your wallet. You can continue.", "err"); $("retry").hidden = false; }
  finally { busy = false; updatePay(); }
}

async function finish() {
  const checks = { ...(job.approval ? { approval: job.approval } : {}), swap: job.swap };
  job.lines.forEach((l, i) => { checks[`payout${job.lines.length === 1 ? "" : `_${i + 1}`}`] = l.hash; });
  const proofs = {};
  for (const [name, hash] of Object.entries(checks)) {
    const t = await verifyTx({ client: pub, hash }).catch(() => null);
    proofs[name] = { hash, tagged: !!t?.codes.includes(TAG), celoscan: `https://celoscan.io/tx/${hash}` };
  }
  const payouts = job.lines.map((l, i) => ({ to: l.to, label: l.label || undefined, usdt: formatUnits(BigInt(l.usdt), 6), cngn: formatUnits(BigInt(l.cngn), 6), ...proofs[`payout${job.lines.length === 1 ? "" : `_${i + 1}`}`] }));
  const single = job.lines.length === 1;
  const tx = single ? { ...(proofs.approval ? { approval: proofs.approval } : {}), swap: proofs.swap, payout: proofs.payout } : { ...(proofs.approval ? { approval: proofs.approval } : {}), swap: proofs.swap };
  const receipt = { at: new Date().toISOString(), via: "web", payer: account, recipient: single ? job.lines[0].to : `${job.lines.length} recipients`, tag: TAG, usdtSpent: formatUnits(BigInt(job.usdtSpent), 6), cngnPaid: formatUnits(BigInt(job.received), 6), tx, payouts };
  const hist = store.get(HIST_KEY, []); hist.push(receipt); store.set(HIST_KEY, hist.slice(-20));
  store.set(KNOWN_KEY, [...new Set([...store.get(KNOWN_KEY, []), ...job.lines.map((l) => l.to)])]);
  const tagged = Object.values(proofs).every((p) => p.tagged);
  $("rSummary").textContent = `Paid ${fmt(job.received)} cNGN to ${single ? job.lines[0].to : `${job.lines.length} people`}. ${tagged ? "All transactions carry the CorridorPay attribution tag." : "A tag check did not pass for one transaction; see the receipt."}`;
  $("rJson").textContent = JSON.stringify(receipt, null, 2);
  $("receipt").hidden = false; $("resume").hidden = true;
  window.__lastReceipt = receipt;
  window.__lastRecord = { swap: job.swap, ...(job.approval ? { approval: job.approval } : {}), payouts: job.lines.map((l) => l.hash) };
  resetRecordButton();
  job.done = true; store.del(JOB_KEY);
  refreshBalances().catch(() => {});
}

/* ---------- optional: add the payment to the public record kept by the desk ---------- */
const RECORDED_KEY = "corridorpay.recorded";
function resetRecordButton() {
  const swap = window.__lastRecord?.swap;
  const done = swap && store.get(RECORDED_KEY, []).includes(swap);
  $("recBtn").disabled = !!done; $("recBtn").textContent = done ? "Added to the public record" : "Add this payment to the public record";
}
async function addToRecord() {
  const body = window.__lastRecord; if (!body) return;
  $("recBtn").disabled = true; say("recMsg", "Checking the transactions on Celo. If the desk was asleep this can take up to a minute…");
  try {
    const r = await fetch(`${DESK}/api/records`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(90_000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `The desk answered with HTTP ${r.status}.`);
    store.set(RECORDED_KEY, [...store.get(RECORDED_KEY, []), body.swap].slice(-50));
    say("recMsg", j.added ? "Added. It will show on the home page." : "This payment is already in the public record.");
    resetRecordButton();
  } catch (e) {
    $("recBtn").disabled = false; say("recMsg", `Could not add it: ${e.message || "the desk did not answer."} You can try again.`);
  }
}

function downloadCsv() {
  const r = window.__lastReceipt; if (!r) return;
  const rows = [["name", "address", "usdt", "cngn", "tx", "tagged"], ...r.payouts.map((p) => [p.label ?? "", p.to, p.usdt, p.cngn, p.hash, p.tagged])];
  const blob = new Blob([rows.map((x) => x.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n")], { type: "text/csv" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `corridorpay-receipt-${r.at.slice(0, 10)}.csv`; a.click();
}

/* ---------- resume an unfinished payment (for example after closing the tab) ---------- */
function offerResume() {
  const j = store.get(JOB_KEY, null);
  if (!j || j.done || j.payer?.toLowerCase() !== account.toLowerCase()) return;
  const sent = j.lines.filter((l) => l.confirmed).length;
  $("resumeText").textContent = `You have an unfinished payment: the swap is done, ${sent} of ${j.lines.length} people have been paid. Your cNGN is safe in your wallet.`;
  $("resume").hidden = false;
}
async function resume() {
  const j = store.get(JOB_KEY, null); if (!j || busy) return;
  job = j; busy = true; $("resume").hidden = true; $("progress").hidden = false; say("payMsg", "");
  step("approve", "done", j.approval, "USD₮ approved"); step("swap", "done", j.swap, "Swap done");
  renderSendList();
  try {
    await ensureCelo();
    for (let i = 0; i < job.lines.length; i++) {
      const l = job.lines[i];
      if (l.hash && !l.confirmed) {
        const r = await pub.getTransactionReceipt({ hash: l.hash }).catch(() => null);
        if (r?.status === "success") { l.confirmed = true; rowState(i, "done"); }
        else if (r) l.hash = null;
        else { await wait(l.hash).then(() => { l.confirmed = true; rowState(i, "done"); }).catch(() => { l.hash = null; }); }
      }
    }
    saveJob(); await sendAll();
  } catch (e) { say("payMsg", friendly(e) + " Your cNGN is safe in your wallet. You can continue.", "err"); $("retry").hidden = false; }
  finally { busy = false; updatePay(); }
}

/* ---------- wiring ---------- */
$("connect").addEventListener("click", chooseWallet);
$("switchWallet").addEventListener("click", () => location.reload());
$("tabOne").addEventListener("click", () => setMode("one"));
$("tabMany").addEventListener("click", () => setMode("many"));
$("form").addEventListener("submit", getQuote);
$("pay").addEventListener("click", pay);
$("retry").addEventListener("click", retry);
$("resumeBtn").addEventListener("click", resume);
$("guardInput").addEventListener("input", updatePay);
$("guardCheck").addEventListener("change", updatePay);
$("csv").addEventListener("change", async (e) => { const f = e.target.files?.[0]; if (f) { $("batchText").value = await f.text(); say("formMsg", ""); } });
$("copy").addEventListener("click", () => navigator.clipboard?.writeText($("rJson").textContent).then(() => { $("copy").textContent = "Copied"; }).catch(() => {}));
$("csvOut").addEventListener("click", downloadCsv);
$("recBtn").addEventListener("click", addToRecord);
window.addEventListener("pagehide", () => { cancelQuote(); });
window.__corridorpay = { ready: true };
