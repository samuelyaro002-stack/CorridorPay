# CorridorPay

An agent that helps Web3 teams pay community moderators and ambassadors in Africa in local stablecoins on Celo.
Built for the Celo "Agents Open for Business" hackathon (code written from 20 Nov 2026).

**Live demo:** https://samuelyaro002-stack.github.io/CorridorPay/ (payout receipts, wallet, identity)
**Tests:** `npm test` (offline, 40 tests, includes the live payout path with a mocked chain and Textile) and `npm run test:e2e` (browser test of the pay page with a simulated wallet)

## Who it is for and what it saves
Web3 teams that pay moderators and ambassadors in Africa. Before: one dollar transfer per person, then each person converts to naira by hand. Now: one swap and every person paid their cNGN share in about a minute, with a receipt. The builder (a Web3 growth strategist in Kaduna) runs this job; named users: Emmanuel (PR group admin) and the contributors paid, see `receipts/payouts.json`.

## Reproduce the core flow
```
git clone https://github.com/samuelyaro002-stack/CorridorPay && cd CorridorPay
npm install
npm test                      # offline checks
npm run preview -- --to 0xRecipient --usdt 1     # real Textile quote, nothing sent
npm run payout -- --to 0xRecipient --usdt 1      # real approve, swap, transfer on Celo (needs a .env, see .env.example: AGENT_PRIVATE_KEY, EXPECTED_WALLET, BUILDER_CODE; plus USD₮ and CELO)
```
Or open the pay page, connect a wallet, and pay one person or several. Which path is the core: the **pay page** is the batch path (one swap, many recipients, the payer signs everything). The **desk** is the agent path (one recipient per call, spending capped per Self-verified human).

Status: in development. Entry wallet `0x1613E23AD93b7dD91AB23812ce29Ba97547a2341`, attribution tag `celo_046f6be4dc48`.

## Register the ERC-8004 identity
```
npm install
cp .env.example .env   # add AGENT_PRIVATE_KEY locally; never commit it
npm run register       # dry run
npm run register:send
```

License: Apache-2.0

## Textile FX flow (Celo mainnet, chain 42220)

Notes from the Textile docs (fx-docs.textilecredit.com), used to design the payout flow:

- Keyless firm quotes work with a one-time `takerProof` (EIP-712 `TakerControl`, valid ~12h). `includeAttribution` is partner-key only, so we add the tag ourselves: every wallet client is extended with `withAttribution(code)` from `@celo/attribution-tags`, which appends the ERC-8021 suffix to the end of the calldata of each transaction we send (approval, swap and transfer). `verifyTx` then reads the tag back from the chain.
- The swap pays the `taker` wallet. There is no recipient field, so a payout is: approve USDT, swap USDT to cNGN, then transfer cNGN to the contributor. Every one of those transactions carries the tag.
- Tokens: USDT `0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e`, cNGN `0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f`.
- Taker fee on Celo is 2 bps. Keyless limits: 60 requests per minute and 4 outstanding quotes per IP.

`npm run preview` prints a free indicative USDT to cNGN quote.

## Proof: first real payout (27 Nov 2026, Celo mainnet)

The builder owed a payment to a speaker from an earlier community event. CorridorPay paid it in cNGN:

| Step | Transaction |
|---|---|
| Approve USDT | [0x6a00…10e96](https://celoscan.io/tx/0x6a00b608c69a02d83c1a36ec25137d52bf25bb286c7051b66233ecdf5db10e96) |
| Swap 5 USDT to 7,190.344889 cNGN on Textile FX | [0xbfca…da252](https://celoscan.io/tx/0xbfca0f7e1328c207667619b1706d569e5f713c7a3af44216060debeaafada252) |
| Pay the speaker 7,190.344889 cNGN | [0x1ed1…a18](https://celoscan.io/tx/0x1ed1376e0833c48467e1ef492acbe9401cf0932b97526559f984d5707bd0ba18) |

All three carry the attribution tag `celo_046f6be4dc48`. The agent wallet was funded by the builder with their own USDT and CELO, so there is no sponsored gas. The payout is builder-funded; the recipient is outside the team. Receipt: `receipts/payouts.json`.

Note: the swap confirmed before the final transfer, because a balance read right after the swap lagged on the RPC node. The transfer was completed with `scripts/finish-payout.mjs`, which reads the amount from the swap's own logs. The main payout script now does the same.

## The desk: Self-verified agents, x402 fee, cNGN payout

`npm start` runs an HTTP desk on the entry wallet. A caller agent asks it to pay someone:

1. **Self Agent ID:** the request must be signed by a Self-registered agent (`SelfAgentVerifier`, mainnet, age 18+, OFAC, one agent per human). Unverified callers get 401 before they ever see a price.
2. **x402 fee:** the caller pays a small fee in USD₮ on Celo (0.02 by default). If the payout then fails, the desk returns a 5xx and x402 does not settle, so the caller is not charged for a payout that did not happen.
3. **Limits:** per payout (10 USDT) and per human per day (20 USDT). The daily limit is keyed to the human's nullifier, so registering more agents does not raise it.
4. **Payout:** Textile quote, approval, swap, then cNGN to the recipient. Every transaction is tagged.

The desk starts in dry-run mode (quotes only, nothing spent). Set `DESK_LIVE=1` to spend. The payout is funded from the desk wallet's own USD₮ float, which the x402 fee does not cover, so keep that float small.

Caller side (the registered Self agent, id 233):

```
npm run ask -- --desk https://YOUR-DESK --to 0xRecipient --usdt 4
```

Known limits: the in-memory daily allowance resets when the service restarts; the desk handles one payout at a time; and if x402 settlement fails after the payout, the desk bears that small loss.

### Sanctions check (OFAC)

Self records three OFAC results per human on-chain (`ofac[0..2]`). The SDK's built-in `requireOFAC()` only reads `ofac[0]`, which came back false for the builder's own ID while the other two passed. The desk therefore requires **both name-based checks (`ofac[1]` and `ofac[2]`)** instead (`src/ofac.mjs`, tested). A human failing either is refused. This is a deliberate, disclosed choice, not a bypass of screening.

## Proof: second payout, through the live desk (28 Nov 2026, Celo mainnet)

x402 fee transaction: https://celoscan.io/tx/0x2d531cb34bc92f4312b53e770f5344e2aab1811407243728fc00ae52bce314d8 (0.02 USD₮, agent 233 to the desk wallet). The desk is back in quotes-only mode because its float is the builder's own money.

With the desk switched to live mode (`DESK_LIVE=1`), a Self-verified agent (ID 233) called the desk, paid the 0.02 USD₮ x402 fee, and the desk ran the payout. Builder-funded, no sponsored gas. $4 USD₮ became 5,760.669811 cNGN, sent to Emmanuel, PR group admin, whom the builder owed for PR work (he consented to be named and confirmed receipt). Hashes are in `receipts/payouts.json`; all three transactions are tagged `celo_046f6be4dc48`.

## Pay page: any team, any wallet (`docs/pay.html`)

A non-custodial page where anyone connects a wallet and pays **one person or several people from a single swap**. The user's own wallet signs a free quote request, then approve, one swap on Textile FX, and one cNGN transfer per person. Every transaction is sent through viem with our attribution tag appended; the page checks the tags onchain and shows a receipt (JSON and CSV). The user pays their own gas. Nothing passes through CorridorPay's servers except, if a browser blocks calling Textile directly, quote requests relayed by the desk (`src/relay.mjs`, an allow-listed pass-through that holds no keys).

- **No fixed cap.** Safety scales with the amount instead: above 100 USD₮ the payer must retype the last 4 characters of the address (one person) or tick "I checked every address" (several people). Token contract addresses are refused as recipients, smart-contract recipients and first-time addresses are flagged, and Textile may decline a size it cannot fill. (The desk for agents keeps small caps, because it spends the builder's float.)
- **Batch:** one line per person, `address, amount in USD₮, name`, pasted or from a CSV, up to 25 people. Everyone gets the same rate, in proportion to their USD₮ amount, and the shares add up to exactly the cNGN the swap delivered (`src/batch.mjs`, tested).
- **If a payment stops half way** (a rejected confirmation, a closed tab) the cNGN is safe in the payer's wallet, and the page continues with only the people not yet paid; nobody is paid twice.
- **Wallets:** the page lists every installed wallet (EIP-6963) instead of taking whichever owns `window.ethereum`.
- Source: `web/pay.mjs`. Build with `npm run build:web` (bundles into `docs/pay.js`, committed so GitHub Pages can serve it).
- Browser test with a simulated wallet and simulated Textile, `node scripts/e2e-pay.mjs`: single and batch payments, tags on every transaction, the relay fallback, a rejected swap, a failure halfway then continuing, resuming after reload, the large-payment confirmation, and the wallet list. It does not touch the network or move money.
- **Status:** on 1 Dec 2026 an outside payer (Emmanuel, PR group admin, named with consent) paid 1.9 USD₮ → 2,748.286318 cNGN to a team member from his own wallet with his own USD₮; the gas he used was left over from a small CELO top-up the builder sent him earlier (receipts/payouts.json). Before that, one live payment through the page has worked (28 Nov 2026: 2 USD₮ to 2,882.5363 cNGN, a builder self-test between two of the builder's own wallets; see `receipts/payouts.json`). A batch of three people (one approve, one swap, three sends, 28 Nov 2026) has also run live: see `receipts/payouts.json`. Live runs are recorded in `receipts/payouts.json` with `"via": "web"`.

## Public record of payments

Payments are kept in a small database (Upstash Redis, free tier) so they survive restarts. Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` on the desk; without them the record lives in memory only.

- **Desk payouts** are saved automatically.
- **Pay-page payments** are saved only if the payer clicks "Add this payment to the public record". The page sends just the transaction hashes. The desk reads the chain itself and saves the payment only if the swap delivered cNGN to the paying wallet, every payout is a cNGN transfer from that wallet, and the swap and payouts carry our tag (`src/records.mjs`, tested). Every number in the record comes from Celo, not from the caller. A repeat of the same swap is ignored, and requests are rate limited.
- `GET /api/records` lists everything. The home page merges it with `receipts/payouts.json`, where the curated entries (with labels) win.
- Records say how a payment was made, not who the payer is. Only entries in `receipts/payouts.json` carry labels such as "outside payer", set by hand after checking who funded the wallet.

## Brand and design

The logo is an original pixel mark: a corridor of four nested arches, seen head-on (the "corridor" in the name). Everything is generated by `brand/make_brand.py` (Pillow, NumPy, fontTools, HarfBuzz, Playwright), so nothing is stock art or a third-party mark:

- `docs/assets/logo.svg`, `logo-mark.svg`, `icon.svg`: vector logo (the wordmark is outlined, so it renders the same everywhere), mark, and app icon.
- `docs/assets/favicon.ico`, `icon-*.png`, `apple-touch-icon.png`, `logo.png`, `og.png`: exports for browsers, phones and social previews.
- `docs/assets/mosaic.webp`, `corridor.png`: the dithered pastel background and the hero artwork.
- Type: [Bricolage Grotesque](https://github.com/ateliertriay/bricolage) (SIL Open Font License 1.1, see `brand/FONT-LICENSE-OFL.txt`), self-hosted in `docs/fonts/`.

Regenerate with `python3 brand/make_brand.py` from the repo root. The visual direction (pastel pixel mosaic, cream cards, large calm headlines) was inspired by a design reference supplied by the builder; no images, logos or text from that site are used.
