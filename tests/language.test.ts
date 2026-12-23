import { test } from "node:test";
import assert from "node:assert/strict";
import { detectLanguage } from "../src/agent/language.ts";

test("Roman Tamil and Tamil-English code switching", () => {
  const examples = [
    "Naalai maalai veetla iruppen, appo kondu vaanga.",
    "Enakku indha order vendaam, thiruppi anuppunga.",
    "Cash illa, online la pay pannalama?",
    "Enakku delivery varala, eppo anuppunga?",
    "Indha address sari illa, pudhu address anuppunga.",
    "Payment link anuppunga please.",
    "Naan veetil irukken, ippo vaanga.",
    "Vendam, order cancel pannunga.",
    "Kondu vaangunga, enakku venum.",
    "Naalaikku kaalam delivery pannunga.",
    "Mudiyathu, panam illa.",
    "Pincode sari illa, addressu vera."
  ];
  for (const text of examples) assert.equal(detectLanguage(text, "en"), "ta", text);
});

test("Roman Tamil markers do not override English or Hinglish", () => {
  const examples = [
    ["Please deliver tomorrow evening", "en"],
    ["I can pay online instead of cash", "en"],
    ["The address is near the station", "en"],
    ["Please send the link", "en"],
    ["Kal shaam ko ghar pe rahunga", "hinglish"],
    ["Mera address galat hai", "hinglish"],
    ["Cash nahi hai, online payment kar sakta hoon", "hinglish"],
    ["कल शाम को भेजिए", "hi"],
    ["நாளை மாலை கொண்டு வாருங்கள்", "ta"]
  ] as const;
  for (const [text, language] of examples) assert.equal(detectLanguage(text, "en"), language, text);
});

test("short confirmations retain the previous language", () => {
  for (const text of ["Yes", "OK", "No", "Stop"]) {
    assert.equal(detectLanguage(text, "ta"), "ta");
  }
});
