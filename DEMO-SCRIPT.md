# CorridorPay demo video script (target 2:45, hard max 3:00)

Record screen + voice. One take per scene, cut together. Use small amounts (1 to 2 USD₮). Say plainly which payments are builder self-tests.

## Before recording
- Wallet (MetaMask, pick it in the picker) holds about 5 USD₮ and a little CELO. Close other tabs, hide bookmarks.
- Open: pay page, Celoscan (swap tx of the latest batch receipt), home page receipts table, a terminal for the desk call.
- Render desk awake (open https://corridorpay-desk.onrender.com once, 30 s). Hard-refresh the Pages site (Ctrl+Shift+R).
- Prepare the batch text (3 lines, your own wallets, 0.5 USD₮ each):
  `0x… , 0.5` x3

## Scene 1: the problem (0:00 to 0:15) — on the home page hero
"Web3 teams pay moderators and ambassadors in Africa in dollars, one transfer at a time, then everyone converts to naira by hand. CorridorPay turns USD₮ into cNGN in one swap and pays each person their share."

## Scene 2: pay a team (0:15 to 1:15) — pay page
1. Click Connect wallet, choose MetaMask. "Non-custodial. CorridorPay never holds funds."
2. Tab "Several people", paste the 3 lines. Click Get quote.
3. Point at the quote: "One swap on Textile FX, firm quote, each person's exact cNGN share, and it flags new or contract addresses."
4. Click Pay. Confirm in the wallet as it goes: approve, swap, then one transfer per person. "No fixed cap. Large payments need an extra confirmation."
5. Receipt appears: "Every transaction carries our onchain tag, verified here." Click Download CSV.

## Scene 2b: cashing out (add 10 s, optional) — Textile FX app
With a wallet holding cNGN, open Textile FX, Withdraw, show a bank partner quote (stop before confirming). "The contributor can send cNGN here and get naira in a Nigerian bank. CorridorPay gets them to cNGN; Textile FX's withdraw flow takes it to the bank." Say it is Textile FX's flow, not ours.

## Scene 3: proof onchain (1:15 to 1:40) — Celoscan
Open the swap tx, then one transfer. "One swap, three sends, tag celo_046f6be4dc48 at the end of the calldata." Show the home page receipts table: "Real payments, listed with hashes. The pay-page ones are my own test runs, and the speaker and Emmanuel payouts went to real recipients."

## Scene 4: the desk for agents (1:40 to 2:20) — terminal + home page "For agents"
"Agents can call the desk over HTTP. It checks a Self Agent ID, requires the human behind it to be 18+ and to pass the name-based sanctions checks, enforces per-human daily caps (10 USD₮ per payout, 20 per human per day), and takes an x402 fee in USD₮."
- Run an unauthenticated call: show the 401 / 402 response.
- Show Emmanuel's payout: "A real payout through the desk: 4 USD₮ became 5,760.67 cNGN for Emmanuel, PR group admin, who agreed to be named." Show the tx on Celoscan.
- "The desk runs in quote-only mode except during a payout, so the float is safe."

## Scene 5: Self Agent ID (2:20 to 2:40)
Show agent ID 10135 and the check-self output. "The agent is registered in the ERC-8004 registry, backed by a Self-verified human. Verification, not a wallet, decides who gets paid and how much."

## Scene 6: close (2:40 to 2:45)
Logo. "CorridorPay. Pay contributors in cNGN. Built on Celo." Show the URL.

## Don'ts
- Don't claim outside users unless an outside wallet has paid by recording day.
- Don't show seed phrases, the x402 API key, or Render env vars.
