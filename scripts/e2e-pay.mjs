/**
 * Browser test of docs/pay.html with a simulated wallet and a simulated Textile FX. No network, no money.
 *   npm run build:web && node scripts/e2e-pay.mjs
 */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");

const USER = "0x1111111111111111111111111111111111111111";
const TO = "0x56F1dC253E1a30c606d37341E386CdAf654D27A3";
const REACTOR = "0x2222222222222222222222222222222222222222";
const USDT = "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", CNGN = "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f";
const RECEIVED = 5760669811n;

const srv = createServer(async (req, res) => {
  const f = req.url.split("?")[0] === "/" ? "/pay.html" : req.url.split("?")[0];
  try { const b = await readFile("docs" + f); res.writeHead(200, { "content-type": ({ ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2" })[f.slice(f.lastIndexOf("."))] ?? "text/html" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const url = `http://127.0.0.1:${srv.address().port}/`;

const walletMock = `(() => {
  const USER=${JSON.stringify(USER)}, REACTOR=${JSON.stringify(REACTOR)}, CNGN=${JSON.stringify(CNGN)}.toLowerCase(), RECEIVED=${RECEIVED}n;
  const T0="0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
  const pad=(a)=>"0x"+a.replace(/^0x/,"").toLowerCase().padStart(64,"0");
  const sent={}; let n=0; let tcount=0; window.__sent=sent; window.__rejectSwapOnce = !!window.__rejectSwapOnce; window.__cngnExtra = window.__cngnExtra ?? 0n;
  const hex=(x)=>"0x"+BigInt(x).toString(16);
  const base=(h)=>({blockHash:"0x"+"ab".repeat(32),blockNumber:"0x10",transactionIndex:"0x0",transactionHash:h});
  window.ethereum = { on(){}, async request({method, params=[]}) {
    switch(method){
      case "eth_requestAccounts": case "eth_accounts": return [USER];
      case "eth_chainId": return "0xa4ec";
      case "wallet_switchEthereumChain": return null;
      case "eth_getBalance": return hex(1000000000000000000n);
      case "eth_blockNumber": return "0x10";
      case "eth_getBlockByNumber": return {...base("0x0"),number:"0x10",hash:"0x"+"ab".repeat(32),parentHash:"0x"+"00".repeat(32),timestamp:hex(Math.floor(Date.now()/1000)),transactions:[],gasUsed:"0x0",gasLimit:"0x1",baseFeePerGas:"0x1",miner:USER,nonce:"0x0",difficulty:"0x0",extraData:"0x",logsBloom:"0x"+"00".repeat(256),sha3Uncles:"0x"+"00".repeat(32),stateRoot:"0x"+"00".repeat(32),receiptsRoot:"0x"+"00".repeat(32),transactionsRoot:"0x"+"00".repeat(32),size:"0x1",totalDifficulty:"0x0",uncles:[],mixHash:"0x"+"00".repeat(32)};
      case "eth_call": {
        const {to,data}=params[0]; const sel=data.slice(0,10);
        if(sel==="0x70a08231") {
          if(to.toLowerCase()!==CNGN) return pad(hex(1000000000n));
          const sw=Object.values(sent).some(t=>t.to.toLowerCase()===REACTOR.toLowerCase());
          let bal=(sw?RECEIVED:0n)+window.__cngnExtra;
          for(const t of Object.values(sent)) if(t.data.startsWith("0xa9059cbb")) bal-=BigInt("0x"+t.data.slice(74,138));
          return pad(hex(bal)); }
        if(sel==="0xdd62ed3e") return pad("0x0");
        return "0x";
      }
      case "eth_getCode": return "0x";
      case "eth_signTypedData_v4": return "0x"+"11".repeat(65);
      case "eth_sendTransaction": {
        const tx=params[0];
        if (tx.to.toLowerCase()===REACTOR.toLowerCase() && window.__rejectSwapOnce) { window.__rejectSwapOnce=false; const e=new Error("User rejected the request."); e.code=4001; throw e; }
        if ((tx.data||"").startsWith("0xa9059cbb")) { tcount++; if (window.__rejectTransfer === tcount) { window.__rejectTransfer = 0; const e=new Error("User rejected the request."); e.code=4001; throw e; } }
        const h="0x"+(++n).toString(16).padStart(64,"0"); sent[h]={to:tx.to,data:tx.data||"0x",from:tx.from}; return h; }
      case "eth_getTransactionByHash": { const t=sent[params[0]]; if(!t) return null; return {...base(params[0]),hash:params[0],from:t.from,to:t.to,input:t.data,value:"0x0",gas:"0x5208",gasPrice:"0x1",nonce:"0x0",type:"0x0",v:"0x1b",r:"0x1",s:"0x1",chainId:"0xa4ec"}; }
      case "eth_getTransactionReceipt": { const t=sent[params[0]]; if(!t) return null;
        const logs = t.to.toLowerCase()===REACTOR.toLowerCase() ? [{...base(params[0]),address:CNGN,topics:[T0,pad(REACTOR),pad(USER)],data:pad(hex(RECEIVED)),logIndex:"0x0",removed:false}] : [];
        return {...base(params[0]),from:t.from,to:t.to,status:"0x1",gasUsed:"0x5208",cumulativeGasUsed:"0x5208",effectiveGasPrice:"0x1",contractAddress:null,logsBloom:"0x"+"00".repeat(256),type:"0x0",logs}; }
      default: return null;
    }
  }};
  window.__mockProvider = window.ethereum;
})();`;

const rfqBody = (expiresAt) => ({ data: { status: "quoted", rfqId: "rfq_abc123456", claimToken: "claim-xyz",
  quote: { takerPays: "4000000", buyAmount: RECEIVED.toString(), expiresAt, reactor: REACTOR },
  transactions: { approval: { to: USDT, data: "0x095ea7b3" + REACTOR.slice(2).padStart(64, "0") + "f".repeat(64) }, swap: { to: REACTOR, data: "0xdeadbeef" } } } });

const browser = await chromium.launch();
let failed = 0;
const ok = (c, m) => { console.log(`${c ? "PASS" : "FAIL"}  ${m}`); if (!c) failed++; };

async function scenario(name, { blockDirect = false, rejectSwap = false, extraInit = "", init = "" }, check) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 1 }); const page = await ctx.newPage();
  const calls = []; page.on("pageerror", (e) => calls.push("PAGEERROR " + e.message));
  await page.addInitScript(`window.__rejectSwapOnce=${rejectSwap};` + init + walletMock + extraInit);
  await page.route("https://api.textilecredit.com/**", (r) => { calls.push("direct " + r.request().url()); return blockDirect ? r.abort() : r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(rfqBody(Date.now() + 60000)) }); });
  await page.route("https://corridorpay-desk.onrender.com/api/records", (r) => { calls.push("record " + r.request().postData()); return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ ok: true, added: true }) }); });
  await page.route("https://corridorpay-desk.onrender.com/relay/**", (r) => { calls.push("relay " + r.request().url()); return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(rfqBody(Date.now() + 60000)) }); });
  await page.goto(url);
  console.log(`\n== ${name}`);
  await check(page, calls);
  await ctx.close();
}
const connect = async (p) => { await p.click("#connect"); await p.click("button.wallet"); await p.waitForSelector("#form:not([hidden])"); };
const quote = async (p) => { await connect(p); await p.fill("#to", TO); await p.fill("#amount", "4"); await p.click("#getQuote"); await p.waitForSelector("#quote:not([hidden])", { timeout: 10000 }); };

await scenario("happy path", {}, async (p, calls) => {
  await quote(p);
  ok((await p.textContent("#qGet")).includes("5,760.6698"), "shows the cNGN the recipient gets");
  ok((await p.textContent("#qPay")).includes("4"), "shows the USD₮ the payer pays");
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-quote.png", fullPage: true });
  await p.click("#pay"); await p.waitForSelector("#receipt:not([hidden])", { timeout: 20000 });
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-done.png", fullPage: true });
  const sent = await p.evaluate(() => Object.values(window.__sent));
  ok(sent.length === 3, `three transactions sent (got ${sent.length})`);
  ok(sent.every((t) => t.data.endsWith("80218021802180218021802180218021")), "every transaction ends with the ERC-8021 attribution marker");
  ok(sent.every((t) => t.data.toLowerCase().includes(Buffer.from("celo_046f6be4dc48").toString("hex"))), "every transaction contains the tag celo_046f6be4dc48");
  const tr = sent[2];
  ok(tr.to.toLowerCase() === CNGN.toLowerCase() && tr.data.startsWith("0xa9059cbb") && tr.data.toLowerCase().includes(TO.slice(2).toLowerCase()) && tr.data.toLowerCase().includes(RECEIVED.toString(16)), "last transaction sends exactly the swap's cNGN to the recipient");
  ok((await p.textContent("#rSummary")).includes("All transactions carry"), "receipt says all transactions are tagged");
  const r = JSON.parse(await p.textContent("#rJson"));
  ok(r.recipient === TO && r.via === "web" && Object.keys(r.tx).join() === "approval,swap,payout" && Object.values(r.tx).every((x) => x.tagged), "receipt JSON is complete");
  ok(!calls.some((c) => c.startsWith("PAGEERROR")), "no page errors");
  ok(!calls.some((c) => c.startsWith("record ")), "nothing is sent to the public record unless the payer clicks");
  await p.click("#recBtn");
  await p.waitForFunction(() => document.getElementById("recMsg").textContent.startsWith("Added"));
  const sentBody = JSON.parse(calls.find((c) => c.startsWith("record ")).slice(7));
  ok(/^0x[0-9a-f]{64}$/i.test(sentBody.swap) && sentBody.payouts.length === 1 && Object.keys(sentBody).sort().join() === "approval,payouts,swap", "only the transaction hashes are sent");
  ok(await p.isDisabled("#recBtn"), "the button is disabled once the payment is recorded");
});

await scenario("Textile blocked by CORS -> desk relay fallback", { blockDirect: true }, async (p, calls) => {
  await quote(p);
  ok(calls.some((c) => c.startsWith("relay ") && c.endsWith("/relay/rfq/request")), "quote came through the relay");
});

await scenario("user rejects the swap, then retries", { rejectSwap: true }, async (p) => {
  await quote(p); await p.click("#pay");
  await p.waitForSelector("#payMsg:not([hidden])", { timeout: 10000 });
  ok((await p.textContent("#payMsg")).includes("rejected"), "shows a plain 'you rejected it' message");
  ok(await p.isDisabled("#pay") === false, "payment can be retried");
  ok((await p.evaluate(() => Object.values(window.__sent).length)) === 1, "only the approval was sent; nothing was swapped");
});

await scenario("bad input is refused before anything is signed", {}, async (p) => {
  await p.click("#connect"); await p.click("button.wallet"); await p.waitForSelector("#form:not([hidden])");
  await p.fill("#to", "0x123"); await p.fill("#amount", "4"); await p.click("#getQuote");
  ok(!(await p.isHidden("#formMsg")), "bad address gives a message");
  await p.fill("#to", USER); await p.click("#getQuote");
  ok((await p.textContent("#formMsg")).toLowerCase().includes("itself") || !(await p.isHidden("#formMsg")), "paying yourself is refused");
  await p.fill("#to", TO); await p.fill("#amount", "0"); await p.click("#getQuote");
  ok(!(await p.isHidden("#formMsg")), "a zero amount is refused");
  await p.fill("#to", "0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f"); await p.fill("#amount", "4"); await p.click("#getQuote");
  ok((await p.textContent("#formMsg")).includes("token contract"), "the cNGN contract is refused as a recipient");
});

await scenario("no fixed cap; a large payment needs the last 4 characters of the address", {}, async (p) => {
  await connect(p); await p.fill("#to", TO); await p.fill("#amount", "150"); await p.click("#getQuote");
  await p.waitForSelector("#quote:not([hidden])");
  ok(!(await p.isHidden("#guard")), "extra confirmation shown above 100 USD₮");
  ok(await p.isDisabled("#pay"), "pay is disabled until it is confirmed");
  await p.fill("#guardInput", "0000"); ok(await p.isDisabled("#pay"), "wrong characters keep it disabled");
  await p.fill("#guardInput", TO.slice(-4)); ok(!(await p.isDisabled("#pay")), "right characters enable it");
});

const decoyInit = `(() => {
  const decoy = { on(){}, async request(){ window.__decoyUsed = true; throw new Error("the default wallet was used"); } };
  const real = window.__mockProvider; window.ethereum = decoy;
  const announce = () => { for (const [uuid, name, provider] of [["d1", "Binance Wallet", decoy], ["t1", "Test Wallet", real]]) window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info: { uuid, name, icon: "", rdns: "test." + uuid }, provider }) })); };
  window.addEventListener("eip6963:requestProvider", announce);
})();`;
await scenario("a default wallet owns window.ethereum, but the user can pick another", { extraInit: decoyInit }, async (p) => {
  await p.click("#connect"); await p.waitForSelector("button.wallet");
  const names = await p.$$eval("button.wallet", (bs) => bs.map((b) => b.textContent.trim()));
  ok(names.length === 2 && names[0] === "Test Wallet" && names[1].startsWith("Binance Wallet") && names[1].includes("own wallet chooser"), `both offered, Binance last with a hint (${names.join(" | ")})`);
  await p.click("button.wallet:has-text('Test Wallet')"); await p.waitForSelector("#form:not([hidden])");
  ok(!(await p.evaluate(() => window.__decoyUsed)), "the default wallet was never touched");
  ok((await p.textContent("#who")).startsWith("0x1111"), "connected with the chosen wallet");
});

await scenario("no wallet at all gives a clear message", { extraInit: "delete window.ethereum;" }, async (p) => {
  await p.click("#connect"); await p.waitForSelector("#walletMsg:not([hidden])", { timeout: 5000 }).catch(() => {});
  ok((await p.textContent("#walletMsg")).includes("No wallet found"), "says no wallet was found");
});

const BATCH = [`${TO}, 1, Emmanuel`, `0x902909eB559A46e4A90F7292A028b32D50D6afD8, 1, Ada`, `0x1C47Cb8C4aeD28fBb89bC9e918E881D43B73e77A\t2\tOgechi`].join("\n");
const transfers = (p) => p.evaluate(() => Object.values(window.__sent).filter((t) => t.data.startsWith("0xa9059cbb")));

await scenario("batch: one swap, three people, exact split, all tagged", {}, async (p) => {
  await connect(p); await p.click("#tabMany"); await p.fill("#batchText", BATCH); await p.click("#getQuote");
  await p.waitForSelector("#quote:not([hidden])");
  ok((await p.textContent("#qCount")).includes("3 people"), "quote lists 3 people");
  ok(!(await p.isDisabled("#pay")), "the pay button is enabled as soon as the price appears");
  ok((await p.$$("#qList li")).length === 3, "each person shown with address and amount");
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + "-batch.png", fullPage: true });
  await p.click("#pay"); await p.waitForSelector("#receipt:not([hidden])", { timeout: 25000 });
  const sent = await p.evaluate(() => Object.values(window.__sent));
  const tr = await transfers(p);
  ok(sent.length === 5 && tr.length === 3, `5 transactions: approve, ONE swap, 3 sends (got ${sent.length}, ${tr.length} sends)`);
  ok(sent.filter((t) => t.to.toLowerCase() === REACTOR.toLowerCase()).length === 1, "exactly one swap");
  ok(sent.every((t) => t.data.endsWith("80218021802180218021802180218021") && t.data.toLowerCase().includes(Buffer.from("celo_046f6be4dc48").toString("hex"))), "every transaction carries the tag");
  const vals = tr.map((t) => BigInt("0x" + t.data.slice(74, 138)));
  ok(vals.reduce((a, b) => a + b, 0n) === RECEIVED, "the sends add up to exactly what the swap delivered");
  ok(vals[0] === 1440167452n && vals[1] === 1440167452n, "equal USD₮ amounts get equal cNGN");
  const r = JSON.parse(await p.textContent("#rJson"));
  ok(r.payouts.length === 3 && r.payouts.every((x) => x.tagged) && r.payouts[0].label === "Emmanuel" && r.recipient === "3 recipients", "receipt lists every person, tagged");
  ok(!(await p.isHidden("#csvOut")), "CSV receipt download is offered");
});

await scenario("batch: a send fails halfway, then continues without paying anyone twice", { init: "window.__rejectTransfer = 2;" }, async (p) => {
  await connect(p); await p.click("#tabMany"); await p.fill("#batchText", BATCH); await p.click("#getQuote");
  await p.waitForSelector("#quote:not([hidden])"); await p.click("#pay");
  await p.waitForSelector("#retry:not([hidden])", { timeout: 20000 });
  ok((await transfers(p)).length === 1, "only the first person was paid before the failure");
  ok((await p.getAttribute("#send-0", "data-state")) === "done" && (await p.getAttribute("#send-1", "data-state")) === "error", "first row done, second row marked as failed");
  ok((await p.textContent("#payMsg")).includes("safe in your wallet") || (await p.textContent("#payMsg")).includes("rejected"), "message says the cNGN is safe");
  await p.click("#retry"); await p.waitForSelector("#receipt:not([hidden])", { timeout: 20000 });
  const tr = await transfers(p);
  ok(tr.length === 3, `continuing sent the other two only (3 sends in total, got ${tr.length})`);
  const to = tr.map((t) => t.data.slice(34, 74).toLowerCase());
  ok(new Set(to).size === 3, "nobody was paid twice");
});

const JOB = JSON.stringify({ id: "rfq_old", payer: USER, at: "2026-11-28T10:00:00Z", usdtSpent: "4000000", received: RECEIVED.toString(), approval: "0x" + "0".repeat(63) + "1", swap: "0x" + "0".repeat(63) + "2", done: false,
  lines: [{ to: TO, label: "Emmanuel", usdt: "2000000", cngn: "2880334905", hash: "0x" + "0".repeat(63) + "3", confirmed: true }, { to: "0x902909eB559A46e4A90F7292A028b32D50D6afD8", label: "Ada", usdt: "2000000", cngn: "2880334906", hash: null, confirmed: false }] });
await scenario("an unfinished payment can be resumed after the page was closed", { init: `localStorage.setItem("corridorpay.job", ${JSON.stringify(JOB)}); window.__cngnExtra = 2880334906n;` }, async (p) => {
  await connect(p); await p.waitForSelector("#resume:not([hidden])");
  ok((await p.textContent("#resumeText")).includes("1 of 2"), "offers to continue and says how many were paid");
  await p.click("#resumeBtn"); await p.waitForSelector("#receipt:not([hidden])", { timeout: 20000 });
  const tr = await transfers(p);
  ok(tr.length === 1 && tr[0].data.toLowerCase().includes("902909eb559a46e4a90f7292a028b32d50d6afd8"), "only the unpaid person was paid");
  ok(await p.evaluate(() => localStorage.getItem("corridorpay.job") === null), "the unfinished-payment record is cleared");
});

await scenario("batch: bad lines are listed with their line numbers, nothing is signed", {}, async (p) => {
  await connect(p); await p.click("#tabMany");
  await p.fill("#batchText", `${TO}, 5\nnot-an-address, 5\n${USER}, 3`); await p.click("#getQuote");
  const msg = await p.textContent("#formMsg");
  ok(msg.includes("Line 2") && msg.includes("your own wallet"), "errors name the line and the problem");
  ok((await p.evaluate(() => Object.keys(window.__sent).length)) === 0, "no transaction was sent");
});

await browser.close(); srv.close();
console.log(failed ? `\n${failed} check(s) failed` : "\nAll browser checks passed");
process.exit(failed ? 1 : 0);
