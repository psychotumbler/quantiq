import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { ALIASES_FOR_NLP, type NamedCompany } from "@/analysis/themes";
import { buildIndex } from "@/nlp/entities";
import { buildPeerMap } from "@/nlp/pipeline";
import { understand } from "@/nlp/understand";
describe("engine speed on adversarial text (after the 5 Dec ALL-CAPS hang)", () => { it("every input finishes in under 500 ms", () => {
  const rows: [string, string, string, string, number][] = JSON.parse(readFileSync("src/nlp/eval/fixtures/universe.json", "utf8"));
  const uni: NamedCompany[] = rows.map(([symbol, name, industry, market, core]) => ({ symbol, name, industry, market: market as "IN", core: !!core }));
  const ctx = { index: buildIndex(uni, ALIASES_FOR_NLP), peers: buildPeerMap(uni) };
  const words = "Reliance Industries Tata Motors Infosys HDFC Bank NHAI order worth Rs 450 crore from Ministry of Defence for supply of to acquire stake in and & , . ; : - ( ) 2026 Q2 FY27 profit rises 12% to ₹1,234.5 cr says sources Goldman Sachs-backed SEBI RBI buyback IPO $500 million".split(" ");
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const gens: [string, () => string][] = [
    ["caps", () => Array.from({ length: 150 }, () => words[Math.floor(rnd() * words.length)]).join(" ").toUpperCase()],
    ["mixed", () => Array.from({ length: 200 }, () => words[Math.floor(rnd() * words.length)]).join(" ")],
    ["nospace", () => Array.from({ length: 40 }, () => words[Math.floor(rnd() * words.length)]).join("").toUpperCase()],
    ["commas", () => Array.from({ length: 40 }, () => words[Math.floor(rnd() * 8)]).join(", ")],
    ["ands", () => Array.from({ length: 40 }, () => words[Math.floor(rnd() * 8)]).join(" and ")],
    ["digits", () => "Rs " + "1".repeat(80) + " crore " + "9,".repeat(60) + " cr"],
    ["spaces", () => "Tata Motors" + " ".repeat(300) + "order" + " ".repeat(300) + "x"],
    ["dots", () => "Tata Motors " + ". ".repeat(200) + "order"],
  ];
  const worst: [number, string, string][] = [];
  for (const [name, g] of gens) for (let i = 0; i < 40; i++) {
    const title = g().slice(0, 600), body = g();
    const t = performance.now();
    understand({ id: "f", title, body, source: "x", url: "", publishedAt: null }, ctx);
    worst.push([performance.now() - t, name, title.slice(0, 80)]);
  }
  worst.sort((a, b) => b[0] - a[0]);
  expect(worst[0][0], `${worst[0][1]}: ${worst[0][2]}`).toBeLessThan(500);
}); });
