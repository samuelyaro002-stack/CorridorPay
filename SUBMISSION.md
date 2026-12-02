# CorridorPay: submission text

Repo: https://github.com/samuelyaro002-stack/CorridorPay · Demo: https://samuelyaro002-stack.github.io/CorridorPay/ · Desk: https://corridorpay-desk.onrender.com · Video: https://youtu.be/Xz0cueUHpv8 · X post: https://x.com/Future_heis/status/2128056157629513811

## One-liner
CorridorPay lets a Web3 team pay its African moderators and ambassadors in cNGN: connect a wallet, list who to pay, one USD₮ to cNGN swap on Textile FX, each person gets their share.

## The user and the job
Web3 communities in Africa pay moderators and ambassadors in dollars, one transfer at a time, and each person then converts to naira by hand. I (Joey, a Web3 growth strategist in Kaduna) run this job for real. The first real payout went to a speaker (5 USD₮ → 7,190.34 cNGN), and the second to Emmanuel, a PR group admin who agreed to be named (4 USD₮ → 5,760.67 cNGN, paid through the desk).

## What happens after the payout
The contributor receives cNGN in their own wallet. From there they can cash out to a Nigerian bank account through Textile FX's withdraw flow: they send cNGN and a listed fiat partner handles KYC and the bank payout. I have used this flow myself and it works well. We do not build or run the bank payout ourselves; CorridorPay's job ends when the cNGN lands in the contributor's wallet.

## Track 1: Stablecoin Corridors (Textile FX)
- Corridor: USD₮ → cNGN on Celo, priced with Textile FX firm quotes (EIP-712 TakerControl proof). The firm quote equals the cNGN actually received.
- Pay page (non-custodial, GitHub Pages): pay one person or up to 25 from a single swap. Shares are split pro rata with exact accounting, new or contract addresses are flagged, large payments need an extra confirmation, and unfinished batches can be resumed. A CSV receipt can be downloaded.
- Every transaction carries our ERC-8021 attribution tag `celo_046f6be4dc48`, verified in the receipt.
- Real payments with hashes are in the repo (`receipts/payouts.json`) and on the home page. The pay-page runs (a single payment, a 3-person batch, and a 2 USD₮ test made while recording the demo video) are my own test runs, labelled as such. On 1 Dec 2026 an outside payer used the pay page: Emmanuel, a PR group admin (named with his consent), paid 1.9 USD₮ → 2,748.286318 cNGN to a member of his team from his own wallet with his own USD₮, and the recipient confirmed receipt. For full transparency: the gas he used was left over from a small CELO top-up I sent him earlier. Swap tx: https://celoscan.io/tx/0xf2eac34ac431602f6bc3f5ac58f7b7adf776d6c63432de4725757780d3929812 A second outside builder (unnamed at their request) paid 1 USD₮ → 1,442.568571 cNGN through the pay page on 2 Dec from their own wallet and USD₮, to a friend's wallet; their gas came from a builder friend, not from us. Payout tx: https://celoscan.io/tx/0x235ea56ce97e8c5f8fd46785936094972e87695e936c3698e7c32ca48d1909b0

## Track 2: Self Agent ID
- The desk is an HTTP API for agents. Callers must hold a Self Agent ID and be backed by a human who is 18+ and passed the name-based sanctions checks. The SDK's built-in OFAC check reads only the first list, so we added a gate that requires the name-based ones, and documented that.
- Per-human (nullifier) limits: 10 USD₮ per payout and 20 USD₮ per human per day, with one agent per human. Callers pay a small x402 fee in USD₮.
- Our own agent is registered in the ERC-8004 registry (agent ID 10135) and made the real payout to Emmanuel. The desk stays in quote-only mode except while running a payout.
- Real use by wallets outside the team: none yet. Our own agent (ID 233) is the only caller so far. A four-step guide for outside builders is live at https://samuelyaro002-stack.github.io/CorridorPay/agents.html and I am inviting Self-verified builders to try it.

## Honest limits
Desk receipts held in memory reset on restart, so the permanent record is Celoscan plus `receipts/payouts.json`. Wallet confirmations are one per step. Atomic batching was left out on purpose because it can strip the attribution tag.
