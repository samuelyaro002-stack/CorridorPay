import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_RECIPIENTS, parseBatch, splitShares } from "../src/batch.mjs";

const A = "0x56F1dC253E1a30c606d37341E386CdAf654D27A3";
const B = "0x902909eB559A46e4A90F7292A028b32D50D6afD8";
const ME = "0x1613E23AD93b7dD91AB23812ce29Ba97547a2341";

test("parses commas, tabs, spaces and an optional name; skips header, blanks and comments", () => {
  const r = parseBatch(`address,amount,name\n# team\n${A}, 25, Emmanuel\n\n${B}\t10.5\tAda Obi\n${A.toLowerCase()} .5`, { payer: ME });
  assert.equal(r.errors.length, 0);
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines.map((l) => l.usdt), [25_000_000n, 10_500_000n, 500_000n]);
  assert.equal(r.lines[0].label, "Emmanuel");
  assert.equal(r.lines[1].label, "Ada Obi");
  assert.equal(r.total, 36_000_000n);
  assert.equal(r.lines[0].to, A);
});

test("reports every bad line in plain words and drops none silently", () => {
  const r = parseBatch([`${A}, 0`, "not an address, 5", `${ME}, 5`, `0x${"a".repeat(40)} 1.1234567`, `${B}, abc`, `0x56F1dC253E1a30c606d37341E386CdAf654D27a3, 3`].join("\n"), { payer: ME });
  assert.equal(r.lines.length, 0);
  assert.equal(r.errors.length, 6);
  assert.match(r.errors[0].error, /more than zero/);
  assert.match(r.errors[2].error, /your own wallet/);
  assert.match(r.errors[3].error, /6 decimal/);
  assert.match(r.errors[5].error, /checksum/);
});

test("refuses token contracts as recipients", () => {
  const r = parseBatch(`0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f, 5`, { payer: ME, tokenAddresses: ["0xF6829D7393dAe24509eb1E52eE8e572e2E271a4f"] });
  assert.equal(r.lines.length, 0);
  assert.match(r.errors[0].error, /token contract/);
});

test("warns about duplicates but keeps them; enforces the recipient limit", () => {
  const r = parseBatch(`${A}, 1\n${A}, 2`, { payer: ME });
  assert.equal(r.lines.length, 2);
  assert.match(r.warnings[0].warning, /line 1/);
  const many = parseBatch(Array.from({ length: MAX_RECIPIENTS + 1 }, (_, i) => `0x${(i + 1).toString(16).padStart(40, "0")}, 1`).join("\n"), { payer: ME });
  assert.ok(many.errors.some((e) => /At most/.test(e.error)));
});

test("shares are proportional and always add up to exactly what the swap delivered", () => {
  const received = 5_760_669_811n;
  const amounts = [1_000_000n, 1_000_000n, 2_000_000n];
  const s = splitShares(received, amounts);
  assert.equal(s.reduce((t, x) => t + x, 0n), received);
  assert.equal(s[0], 1_440_167_452n);
  assert.equal(s[2], 2_880_334_905n + (received - (1_440_167_452n * 2n + 2_880_334_905n)));
  for (let n = 1; n <= 25; n++) {
    const am = Array.from({ length: n }, (_, i) => BigInt((i + 1) * 333_333 + 7));
    const r = BigInt(1_000_000_007 * n + 13);
    assert.equal(splitShares(r, am).reduce((t, x) => t + x, 0n), r);
  }
});

test("a single recipient gets everything; nonsense input throws", () => {
  assert.deepEqual(splitShares(123n, [5n]), [123n]);
  assert.throws(() => splitShares(1n, []), /Nobody/);
  assert.throws(() => splitShares(1n, [0n]), /zero/);
});
