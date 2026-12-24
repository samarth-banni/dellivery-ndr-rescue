import { readFile } from "node:fs/promises";
import { detectLanguage } from "./language.ts";
import type { Language } from "./types.ts";

type Example = { text: string; expected: Language; variant: string };
const file = new URL("../../tests/fixtures/language-holdout.jsonl", import.meta.url);
const examples = (await readFile(file, "utf8")).trim().split(/\r?\n/)
  .map(line => JSON.parse(line) as Example);
const groups = new Map<string, { correct: number; total: number }>();
const failures: { text: string; expected: Language; actual: Language; variant: string }[] = [];
for (const example of examples) {
  const actual = detectLanguage(example.text, "en");
  const group = groups.get(example.variant) ?? { correct: 0, total: 0 };
  group.total++;
  if (actual === example.expected) group.correct++;
  else failures.push({ ...example, actual });
  groups.set(example.variant, group);
}
console.log(JSON.stringify({
  total: examples.length, correct: examples.length - failures.length,
  groups: Object.fromEntries(groups), failures
}, null, 2));
if (failures.length) process.exitCode = 1;
