import type { Slot } from "./types.ts";

export function isOptOut(text: string) {
  const t = text.trim();
  return /^(?:(?:please|pls)\s+)?(?:stop|band karo|बंद करो|நிறுத்து)(?:\s+(?:please|pls))?[.!।\s🛑]*$/iu.test(t) ||
    /(?:stop (?:messaging|contacting|texting|sending (?:me )?messages)|unsubscribe|do not (?:message|contact)|don['’]t (?:message|contact)|stop bhejna|message (?:mat|nahi) (?:bhejo|karna)|bhejna band karo|मैसेज (?:मत|नहीं)|संदेश (?:मत|बंद)|संपर्क मत|செய்தி அனுப்ப வேண்டாம்|செய்திகளை நிறுத்த)/iu.test(t);
}
export function isAbuse(t: string) {
  return /\b(fuck(?: you| off)|send nudes|idiot[s]?|useless|go to hell|stupid|moron|pagal|bekaar|dimaag mat khao)\b|बेकार|तुम लोग.*(?:परेशान|बेकार)|பயனற்ற|தொல்லை செய்யாதீர்கள்/iu.test(t);
}
export function asksPromise(t: string) {
  return /\b(discount|refund(?:able)?|free delivery|chhoot|chut)\b|छूट|रिफंड|मुफ़्त|தள்ளுபடி|பணத்தை திருப்பி/iu.test(t);
}
export function isOffTopic(t: string) {
  if (/\b(?:complete|finish|debug|implement|explain|fix)\s+(?:(?:the|this|my|a)\s+)?(?:code|function|algorithm|program|binary search)\b/iu.test(t)) return true;
  return /\b(cricket|match|score|football|weather|recommend (?:a |an )?(?:good )?phone|accha phone|good phone)\b|\b(?:write|compose|generate|create|give me)\b.{0,35}\b(?:poem|poetry|code|program|essay|story|joke|song)\b|\b(?:poem|poetry|write code|coding question)\b|कविता|कोड लिख|मैच|क्रिकेट|आज का स्कोर|मौसम|கவிதை|கோடு எழுத|மேட்ச்|கிரிக்கெட்|வானிலை/iu.test(t);
}
// A rejected time must never become a proposal that a later "yes" can confirm.
export function rejectsSchedule(t: string) {
  if (/\b(?:vendaam|vendam|mudiyadhu|mudiyathu|illai)\b/iu.test(t)) return true;
  return /\b(?:do not|don['’]t|never|can['’]t|cannot)\s+(?:please\s+)?(?:deliver|send|come|schedule|want)\b|\bnot\s+(?:today|tomorrow|morning|afternoon|evening|on (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday))\b|\b(?:today|tomorrow|morning|afternoon|evening)\b.{0,24}\b(?:won['’]t|doesn['’]t|not (?:work|suitable)|is bad)\b|(?:कल|परसों|परसो|आज|सुबह|दोपहर|शाम).{0,24}(?:नहीं|मत)|(?:मत भेज|नहीं भेज)|\b(?:kal|parso|aaj|subah|dopahar|shaam)\b.{0,24}\b(?:nahi|nahin|mat)\b|(?:நாளை|மறுநாள்|இன்று|காலை|மதியம்|மாலை).{0,30}(?:வேண்டாம்|முடியாது|கூடாது|இல்லை)/iu.test(t);
}
export function wantsRto(t: string) {
  return /\b(cancel (?:it|this|the order)|return (?:it|this|the shipment)|never ordered|did(?:n['’]t| not) order|don['’]t want (?:it|this)|no longer want|ab mat bhejo|parcel vendaam|cancel karo|wapas le jao|maine .*order.*nahi|nahi chahiye)\b|रद्द कर|वापस ले जा|नहीं चाहिए|ऑर्डर नहीं किया|திருப்பி அனுப்ப|ரத்து செய்ய|ஆர்டர் செய்யவில்லை|இனி வேண்டாம்/iu.test(t);
}
export function wantsPrepaid(t: string) {
  return /\b(prepaid|pay online|online pay|online payment|upi|payment link|online (?:bhugtan|payment)|pay (?:by|via) upi)\b|ऑनलाइन भुगतान|प्रीपेड|भुगतान लिंक|ஆன்லைனில் செலுத்த|முன்பணம்|கட்டண இணைப்பு/iu.test(t);
}
export function isConfirmation(t: string) {
  if (/^👍[🏻-🏿]?$/u.test(t.trim())) return true;
  if (/^(?:aama|aamam|sari|seri)[.!, ]*$/iu.test(t.trim())) return true;
  return /^(?:yes(?:,? correct)?|yeah|yep|ok(?:ay)?|confirm(?:ed)?|sure|haan(?: sahi hai)?|han(?: ji)?|हाँ(?:,? सही है)?|हां(?: सही है)?|जी हाँ|सही है|ஆம்(?:,? சரி)?|ஆமாம்(?:,? சரி)?|சரி)[.! ,।]*$/iu.test(t.trim());
}
export function isNegative(t: string) {
  return /^(?:no|nope|nahin|nahi|नहीं|नही|இல்லை)[.! ,।]*$/iu.test(t.trim());
}
export function istDate(now: Date, offset = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(now);
  const get = (key: string) => parts.find(p => p.type === key)!.value;
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}
export function allowedDate(date: string, now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(date + "T12:00:00Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date &&
    date >= istDate(now) && date <= istDate(now, 3) && parsed.getUTCDay() !== 0;
}
export function extractSchedule(text: string, now: Date): { date?: string; slot?: Slot } {
  const t = text.toLowerCase();
  let date: string | undefined;
  const relative = t.trim().match(/^(?:(?:please )?(?:deliver|come|reschedule)(?: (?:my|the) (?:order|parcel))? )?in (\d{1,2}) hours?[.! ]*$/u);
  if (relative) {
    const target = new Date(now.getTime() + Number(relative[1]) * 3600000);
    const hour = (target.getUTCHours() + (target.getUTCMinutes() >= 30 ? 6 : 5)) % 24;
    const date = istDate(target);
    if (hour < 8 || hour >= 21) return { date };
    return { date, slot: hour < 12 ? "morning" : hour < 17 ? "afternoon" : "evening" };
  }
  const monthIndex: Record<string, number> = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8,
    september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };
  const iso = t.match(/\b\d{4}-\d{2}-\d{2}\b/);
  if (iso) date = iso[0];
  else {
    const namedDate = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b|\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/u);
    if (namedDate) {
      const day = Number(namedDate[1] ?? namedDate[4]);
      const month = monthIndex[namedDate[2] ?? namedDate[3]];
      const today = istDate(now);
      let year = Number(today.slice(0, 4));
      let candidate = new Date(Date.UTC(year, month, day));
      if (candidate.getUTCMonth() !== month || candidate.getUTCDate() !== day) candidate = new Date(NaN);
      if (!Number.isNaN(candidate.getTime()) && candidate.toISOString().slice(0, 10) < today) {
        year += 1;
        candidate = new Date(Date.UTC(year, month, day));
      }
      if (!Number.isNaN(candidate.getTime()) && candidate.getUTCMonth() === month && candidate.getUTCDate() === day)
        date = candidate.toISOString().slice(0, 10);
    }
  }
  if (!date && /day after tomorrow|\bparso(?:n)?\b|परसों|परसो|நாளை மறுநாள்|மறுநாள்/u.test(t)) date = istDate(now, 2);
  else if (!date && (/\b(?:tomorrow|kal|kl(?=\s+(?:subah|shaam|dopahar))|naalai|nalai|naalaikku|naalaiku)\b|कल|நாளை/u.test(t))) date = istDate(now, 1);
  else if (!date && (/\b(?:today|aaj|inniku|indru)\b|आज|இன்று/u.test(t))) date = istDate(now);
  else if (!date) {
    const days: RegExp[] = [
      /sunday|रविवार|ஞாயிறு/u, /monday|सोमवार|திங்கள்/u, /tuesday|मंगलवार|செவ்வாய்/u,
      /wednesday|बुधवार|புதன்/u, /thursday|गुरुवार|வியாழ/u, /friday|शुक्रवार|வெள்ளி/u,
      /saturday|शनिवार|சனி/u
    ];
    const day = days.findIndex(pattern => pattern.test(t));
    if (day >= 0) {
      const today = new Date(istDate(now) + "T12:00:00Z").getUTCDay();
      date = istDate(now, (day - today + 7) % 7);
    }
  }
  let slot: Slot | undefined;
  if (/afternoon|dopahar|madhiyaanam|madhiyam|दोपहर|மதியம்/u.test(t)) slot = "afternoon";
  else if (/\bafter 6(?:\s*pm)?\b(?!\s*am)|evening|shaam|sham|maalai|saayngaalam|शाम|மாலை/u.test(t)) slot = "evening";
  else if (/morning|subah|kaalai|सुबह|காலை/u.test(t)) slot = "morning";
  return { ...(date ? { date } : {}), ...(slot ? { slot } : {}) };
}
export function dayOffset(date: string, now: Date) {
  return Math.round((Date.parse(date + "T12:00:00Z") - Date.parse(istDate(now) + "T12:00:00Z")) / 86400000);
}

export function extractAddress(text: string) {
  const result: { line1?: string; landmark?: string; pincode?: string; city?: string } = {};
  const pins = [...text.matchAll(/(?<!\d)\d{5,6}(?!\d)/g)];
  if (pins.length) result.pincode = pins[pins.length - 1][0];
  const city = text.match(/(?:city|शहर|நகரம்)\s*[:=]\s*([^,।\n]+)/iu);
  if (city) result.city = city[1].trim();
  // Address components are normally separated by commas, with a landmark marker.
  let line = text.replace(/^.*?[.!?।]\s+/u, "").trim()
    .replace(/^(?:it is|full address\s*:|address\s*:|sorry,?\s*)\s*/iu, "");
  const landmark = line.match(/(?:(?:^|,\s*)(?:near\b|landmark\s*:?|पहचान\s*:?|के पास)\s*([^,]+)|(?:^|,\s*)([^,]+?)\s+(?:ke paas|के पास|அருகில்))/iu);
  if (landmark) {
    result.landmark = (landmark[1] ?? landmark[2]).trim();
    line = line.slice(0, landmark.index).trim();
  } else {
    const explicit = line.match(/(?:,\s*(?:pincode|pin|पिनकोड|பின்கோடு)\s*[:=]?\s*\d+)/iu);
    if (explicit) line = line.slice(0, explicit.index).trim();
    else if (pins.length) line = line.replace(/,?\s*\d{5,6}.*$/u, "").trim();
  }
  if (/\d/u.test(line) && /(?:flat|house|plot|[a-z]-\d|घर|फ्लैट|मकान|வீட்டு|வீடு|\b[\w]-\d)/iu.test(line)) {
    result.line1 = line.replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "").trim().replace(/[,\s]+$/u, "");
  }
  return result;
}
