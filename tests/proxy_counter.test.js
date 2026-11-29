"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseList, countProxies } = require("../inventory.js");
const count = (...decks) => countProxies(decks.map((text) => parseList(text)));

test("counts total minus smallest non-zero deck quantity (3, 2, 2 -> 5 proxies)", () => {
  const result = count(
    "3 Thoughtseize\n20 Swamp",
    "2 Thoughtseize\n20 Island",
    "2 Thoughtseize\n20 Forest"
  );
  assert.equal(result.text, "5 Thoughtseize");
  assert.equal(result.totalProxies, 5);
  assert.equal(result.separateTotal, 67);
  assert.equal(result.proxyRows.length, 1);
  assert.deepEqual(result.proxyRows[0].quantities, [3, 2, 2]);
});

test("ignores decks that do not play a card and omits single-deck cards from proxy output", () => {
  const result = count(
    "3 Thoughtseize\n4 Fatal Push\n20 Swamp",
    "2 Thoughtseize\n2 Fatal Push\n20 Island",
    "2 Thoughtseize\n20 Forest",
    "4 Lightning Bolt\n20 Mountain"
  );
  assert.equal(result.text, "5 Thoughtseize\n4 Fatal Push");
  assert.equal(result.totalProxies, 9);
  assert.deepEqual(result.proxyRows.map((row) => [row.name, row.proxies, row.quantities]), [
    ["Thoughtseize", 5, [3, 2, 2, 0]],
    ["Fatal Push", 4, [4, 2, 0, 0]],
  ]);
});

test("returns empty proxy list when decks share no cards", () => {
  const result = count("4 Llanowar Elves\n20 Forest", "4 Lightning Strike\n20 Mountain");
  assert.equal(result.text, "");
  assert.equal(result.totalProxies, 0);
  assert.equal(result.proxyRows.length, 0);
  assert.equal(result.rows.length, 4);
});

test("adds duplicate lines and main plus sideboard within each deck first", () => {
  const result = count(
    "Deck\n2 Negate (FDN) 710\nSideboard\n1 NEGATE",
    "Deck\n1 Negate\nSideboard\n1 Negate",
    "Deck\n2 Negate"
  );
  assert.equal(result.text, "5 Negate");
  assert.deepEqual(result.rows[0].quantities, [3, 2, 2]);
});

test("matches printings, foils, Unicode apostrophes, double-faced exports, and CSV", () => {
  const result = count(
    "1 Sheoldred’s Edict (ONE) 108 *F*\n2 Fable of the Mirror-Breaker // Reflection of Kiki-Jiki",
    "Name,Quantity\nSheoldred's Edict,3\nFable of the Mirror-Breaker,1"
  );
  assert.equal(result.text, "3 Sheoldred’s Edict\n2 Fable of the Mirror-Breaker // Reflection of Kiki-Jiki");
  assert.equal(result.totalProxies, 5);
});

test("proxy count covers every other deck regardless of which deck holds the real copies, and is minimal", () => {
  const decks = [
    "3 Thoughtseize\n4 Fatal Push\n1 Duress",
    "2 Thoughtseize\n2 Fatal Push\n4 Negate",
    "2 Thoughtseize\n3 Duress\n2 Negate",
    "1 Fatal Push\n20 Mountain",
  ].map((text) => parseList(text));
  const result = countProxies(decks);
  for (const row of result.rows) {
    const active = row.quantities.filter((qty) => qty > 0);
    const total = active.reduce((sum, qty) => sum + qty, 0);
    // Placing real copies in any deck using the card leaves all other decks covered by proxies.
    for (const realCount of active) {
      assert.ok(row.proxies >= total - realCount);
    }
    // Lowering the proxy count by 1 breaks coverage when the smallest-copy deck holds the real copies.
    if (row.proxies > 0) {
      assert.ok(active.some((realCount) => row.proxies - 1 < total - realCount));
    } else {
      assert.equal(active.length, 1);
    }
  }
});
