/** Pure helpers for paying several people from one swap. No network, so they are tested offline. */
import { getAddress, isAddress, parseUnits } from "viem";

export const MAX_RECIPIENTS = 25;
const LINE = /^(0x[0-9a-fA-F]{40})[\s,;]+(\d+(?:\.\d+)?|\.\d+)(?:[\s,;]+(.+))?$/;

/**
 * Reads pasted text (or a CSV): one person per line, "address, amount in USD₮, optional name".
 * A header row, blank lines and lines starting with # are skipped. Returns the valid lines plus a
 * plain-language error for every line that is not valid, so nothing is silently dropped.
 */
export function parseBatch(text, { payer, tokenAddresses = [] } = {}) {
  const lines = [], errors = [], warnings = [];
  const blocked = new Set(tokenAddresses.map((a) => a.toLowerCase()));
  const seen = new Map();
  String(text ?? "").split(/\r?\n/).forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith("#") || /^address\b/i.test(s)) return;
    const no = i + 1;
    const m = LINE.exec(s);
    if (!m) return errors.push({ line: no, error: "Use: address, amount, optional name (for example 0xabc…, 25, Emmanuel)." });
    if (!isAddress(m[1])) return errors.push({ line: no, error: "This address has a wrong capital-letter pattern (checksum). Copy it again from the wallet." });
    const to = getAddress(m[1]);
    if (payer && to === getAddress(payer)) return errors.push({ line: no, error: "This is your own wallet. A payment must go to someone else." });
    if (blocked.has(to.toLowerCase())) return errors.push({ line: no, error: "This is a token contract address. Sending there would lose the money." });
    let usdt;
    try { usdt = parseUnits(m[2].startsWith(".") ? `0${m[2]}` : m[2], 6); } catch { return errors.push({ line: no, error: "The amount is not a valid number." }); }
    if (m[2].split(".")[1]?.length > 6) return errors.push({ line: no, error: "USD₮ has at most 6 decimal places." });
    if (usdt <= 0n) return errors.push({ line: no, error: "The amount must be more than zero." });
    if (seen.has(to)) warnings.push({ line: no, warning: `Same address as line ${seen.get(to)}. They will be paid twice.` }); else seen.set(to, no);
    lines.push({ to, usdt, label: (m[3] ?? "").trim().slice(0, 40), line: no });
  });
  if (lines.length > MAX_RECIPIENTS) errors.push({ line: 0, error: `At most ${MAX_RECIPIENTS} people per batch. Split the list in two.` });
  const total = lines.reduce((t, l) => t + l.usdt, 0n);
  return { lines, errors, warnings, total };
}

/**
 * Splits the cNGN a swap delivered between recipients in proportion to their USD₮ amounts.
 * Everyone gets the same rate. The shares always add up to exactly `received`: the few units of
 * rounding dust go to the last person.
 */
export function splitShares(received, amounts) {
  if (!amounts.length) throw new Error("Nobody to pay.");
  const total = amounts.reduce((t, a) => t + a, 0n);
  if (total <= 0n) throw new Error("The amounts add up to zero.");
  const shares = amounts.map((a) => (received * a) / total);
  shares[shares.length - 1] += received - shares.reduce((t, s) => t + s, 0n);
  return shares;
}
