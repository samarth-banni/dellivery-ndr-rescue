import type { SupportCategory } from "./types.ts";

// Explicit order-support signals keep unrelated conversation in the normal
// redirect flow and leave delivery scheduling and payment-mode requests alone.
export function orderSupportCategory(text: string): SupportCategory | undefined {
  const t = text.toLowerCase().normalize("NFKC");
  if (/\b(?:already paid|payment kar diya|(?:amount|charge) (?:is |was )?(?:wrong|incorrect))\b/iu.test(t)) return "billing";
  if (/^(?:please )?(?:call me|give me a call)(?: please)?[.! ]*$/iu.test(t.trim())) return "order_query";
  if (/\b(?:hurt|harm|attack) (?:the |your )?(?:rider|driver|courier)\b|\b(?:my legal rights|consumer rights|different recipient|different person|manager call me)\b/iu.test(t)) return "order_query";
  if (/\b(?:payment link (?:has )?expired|expired payment link)\b/iu.test(t)) return "billing";
  if (/\b(?:rescheduled (?:date|slot) is wrong|another person['’]s home)\b/iu.test(t)) return "order_query";
  const item = /\b(item|product|parcel|order|goods|shirt|shoes|phone|package|piece)\b|सामान|प्रोडक्ट|ऑर्डर|पार्सल|பொருள்|ஆர்டர்|பார்சல்|itemu|productu/iu.test(t);
  if (/\b(refund|money back)\b|रिफंड|पैसे वापस|பணம் திரும்ப|refund venum|paise wapas/iu.test(t) &&
      (item || /\b(my refund|refund status|refund for|money back)\b|रिफंड|पैसे वापस|பணம் திரும்ப/iu.test(t))) return "refund";
  if (/\b(charged twice|double charged|wrong charge|billing|invoice|bill copy|payment deducted|payment failed)\b|दो बार पैसे|बिल चाहिए|इनवॉइस|पैसे कट|இருமுறை பணம்|பில் வேண்டும்|இன்வாய்ஸ்/iu.test(t)) return "billing";
  if (!/\b(delivery|deliver|courier|shipment|tracking|track|address|slot|schedule)\b|डिलीवरी|पता|டெலிவரி|முகவரி/iu.test(t) &&
      /\b(?:question about|help with|issue with|problem with) (?:my |the |this )?order\b|ऑर्डर में समस्या|ऑर्डर के बारे में मदद|ஆர்டர் பற்றி உதவி|order (?:mein problem|ke baare mein help)/iu.test(t)) return "order_query";
  if (!item) return undefined;
  if (/\b(damaged|broken|cracked|torn|leaking|defective)\b|टूटा|टूटी|खराब मिला|क्षतिग्रस्त|உடைந்த|சேதம்|odanj|damage aay/iu.test(t)) return "damaged_item";
  if (/\b(wrong|different|incorrect) (?:item|product|size|colou?r|shirt|shoes)\b|\b(?:sent|received|got) (?:a |the )?(?:wrong|different)\b|गलत (?:सामान|प्रोडक्ट|साइज़)|தவறான பொருள்|வேற (?:பொருள்|item)|wrong item|galat (?:samaan|product)/iu.test(t)) return "wrong_item";
  if (/\b(missing (?:item|product|piece)|(?:item|product|piece) (?:is |was )?missing|one item missing)\b|एक सामान गायब|सामान कम|ஒரு பொருள் இல்லை/iu.test(t)) return "missing_item";
  if (!/\b(address|delivery|slot|schedule|tracking)\b|पता|முகவரி/iu.test(t) &&
      /\b(exchange|replacement|replace|quality issue|size issue|doesn['’]t fit)\b|बदलना|साइज़ छोटा|மாற்ற வேண்டும்|அளவு சரியில்லை|replace karo/iu.test(t)) return "product_issue";
  return undefined;
}
