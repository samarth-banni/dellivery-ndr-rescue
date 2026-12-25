import type { Language, Slot } from "./types.ts";

// Roman Tamil has no standard spelling. Require multiple markers, or one
// distinctive marker, so ordinary English and Hinglish remain stable.
const tamilDistinctive = new Set([
  "enakku", "yenakku", "ungalku", "ungalukku", "ungal", "indha", "intha",
  "vanakkam", "nandri", "aama", "aamam",
  "naalai", "naalaikku", "naalaiku", "nalai", "maalai", "kaalai",
  "madhiyaanam", "madhiyam", "veetla", "veetuku", "veettukku", "veetil",
  "vendaam", "vendam", "vendum", "venum", "thiruppi", "tiruppi",
  "anuppunga", "anupunga", "anuppungal", "pannalama", "pannunga",
  "irukken", "iruppen", "irupen", "konduvaanga",
  "vaanga", "vaangunga", "vandhuchu", "varala", "theriyala", "veetoda", "maathanum", "pakkathula"
]);
const tamilContext = new Set([
  "illa", "illai", "illae", "appo", "appuram", "kondu", "vandhu",
  "anuppa", "pannitu", "pannala", "pannalam", "mudiyadhu", "mudiyathu",
  "saayngaalam", "inniku", "indru", "addressu", "veedu", "panam", "vera", "pudhu", "irukku", "thappa"
]);

function isRomanTamil(text: string): boolean {
  const words = new Set(text.toLowerCase().match(/[a-z]+/g) ?? []);
  let distinctive = 0;
  let context = 0;
  for (const word of words) {
    if (tamilDistinctive.has(word)) distinctive++;
    else if (tamilContext.has(word)) context++;
  }
  return distinctive >= 1 || context >= 2;
}

const languageWords = new Set([
  ...tamilDistinctive, ...tamilContext,
  ...`haan han kal parso subah dopahar shaam chahiye nahi nahin galat bhej wapas karo karna paas sahi lunga batao mujhe ghar mera maine
  आप मुझे कल आज सुबह शाम नहीं चाहिए भेजें घर पता मेरा वापस
  நான் எனக்கு நாளை காலை மாலை வேண்டாம் இல்லை வீடு முகவரி பணம்
  veetoda thappa irukku maathanum vera pudhu pakkathula pannala pannave
  inniku saayngaalam vandhu kudunga ippo konjam anuppuren
  wala wali dusri gali mein gaya tha hai hoon sakta bhejna
  please tomorrow today delivery order address payment cash online morning evening return
  `.toLowerCase().trim().split(/\s+/u)
]);

// Only fixed vocabulary and script presence are sent for verification.
export function languageEvidence(text: string) {
  const normalized = text.toLowerCase().normalize("NFKC");
  const words = normalized.match(/[\p{L}\p{M}]+/gu) ?? [];
  return {
    scripts: {
      latin: /[a-z]/i.test(normalized),
      devanagari: /[\u0900-\u097F]/u.test(normalized),
      tamil: /[\u0B80-\u0BFF]/u.test(normalized)
    },
    words: [...new Set(words.filter(word => languageWords.has(word)))].sort()
  };
}

export function detectLanguage(text: string, previous: Language): Language {
  if (/[\u0B80-\u0BFF]/u.test(text)) return "ta";
  if (/[\u0900-\u097F]/u.test(text)) return "hi";
  if (isRomanTamil(text)) return "ta";
  if (/\b(?:gali mein|gaya tha|dusri gali|delivery wala)\b/iu.test(text)) return "hinglish";
  if (/\b(haan|han|kal|parso|subah|dopahar|shaam|chahiye|nahi|nahin|galat|bhej|wapas|karo|karna|paas|sahi|lunga|lunga|batao|mujhe|ghar|mera|maine|bekaar|shukriya|dhanyavaad|namaste)\b/i.test(text)) return "hinglish";
  if (/^(stop|yes|no|ok|okay|correct|sari|seri)[.! ,]*$/i.test(text)) return previous;
  if (/[a-z]/i.test(text)) return "en";
  return previous;
}

const romanHindi = new Set("haan han kal parso subah dopahar shaam chahiye nahi nahin galat bhej wapas karo karna paas sahi lunga batao mujhe ghar mera maine wala wali dusri gali mein gaya tha hai hoon sakta bhejna shukriya dhanyavaad namaste".split(" "));
const englishSignals = new Set("the a an i my me we you it is are can could would please help delivery deliver tomorrow today morning afternoon evening address order payment cash online link return parcel send time home office want need not".split(" "));

// Route uncertain Latin-script messages to Gemini. Short acknowledgements
// preserve the previous language and do not need another request.
export function shouldVerifyLanguage(text: string, local: Language): boolean {
  const normalized = text.trim().toLowerCase().normalize("NFKC");
  if (/^(stop|yes|no|ok|okay|correct)[.! ,]*$/i.test(normalized)) return false;
  const tamil = /[\u0B80-\u0BFF]/u.test(normalized);
  const hindi = /[\u0900-\u097F]/u.test(normalized);
  if (tamil || hindi) return tamil && hindi;
  const words = new Set(normalized.match(/[a-z]+/g) ?? []);
  if (!words.size) return false;
  const count = (vocabulary: Set<string>) => [...words].filter(word => vocabulary.has(word)).length;
  const taStrong = count(tamilDistinctive);
  const taContext = count(tamilContext);
  const hi = count(romanHindi);
  const en = count(englishSignals);
  if (local === "ta") return taStrong === 0 || taStrong + taContext < 2 || hi > 0;
  if (local === "hinglish") return hi < 2 || en > 0 || taStrong + taContext > 0;
  if (local === "en") {
    return taStrong + taContext + hi > 0 || en < 2;
  }
  return true;
}

export function preferredLanguage(value?: string | null): Language {
  return value === "hi" || value === "ta" || value === "hinglish" ? value : "en";
}

const messages = {
  en: {
    greeting: "Hi! How can I help with your delivery?",
    checkIn: "I’m doing well, thanks for asking! 👋",
    identity: "I’m Dellivery Assist, the delivery assistant for this shipment. I can help arrange another delivery attempt or correct your address.",
    introGreeting: "Hi {name} 👋 How can I help with your delivery?",
    thanks: "You’re welcome! Let me know if you still need help with the delivery.",
    goodbye: "Goodbye! If you still need help with the delivery, reply here.",
    unreachable: "We couldn’t complete your delivery. Which day and slot works for you: morning, afternoon or evening?",
    future: "When would you like us to re-attempt delivery? Please choose a day and morning, afternoon or evening.",
    address: "Please share the house or flat number, street, landmark, city and six-digit pincode.",
    refused: "We couldn’t complete the delivery. Would you like another attempt, or should we return the shipment?",
    cod: "If cash isn’t convenient, we can request a prepaid payment link. Would you like that or another delivery attempt?",
    schedule: "Should I schedule delivery for {date}, {slot}?",
    addressConfirm: "Please confirm this address: {line1}, near {landmark}, {city}, {pincode}.",
    prepaid: "Should I switch this shipment to prepaid and request a payment link?",
    rto: "Should I mark this shipment for return to origin?",
    date: "Please choose a date from today to three days ahead, excluding Sunday, and a morning, afternoon or evening slot.",
    choosePin: "Which one is the correct pincode for this delivery?",
    pin: "That pincode is incomplete or outside the service area. Please share the correct six-digit pincode.",
    details: "Please share the missing delivery details so I can confirm them.",
    opt: "You’re opted out. We won’t send further messages.",
    close: "Sorry for the inconvenience. I’ll close this conversation. You can contact the Dellivery desk if you need help.",
    redirect: "I can only help with delivery questions for this shipment.",
    handoff: "I’ve shared your order issue with our team. They’ll contact you soon about it.",
    promise: "I can’t offer refunds, discounts or free delivery. I can help arrange another attempt or a return.",
    done: "Your requested update has been recorded.",
    paid: "Your payment link has been requested. Dellivery will send it so you can pay online.",
    failed: "I couldn’t confirm the update yet. The Dellivery desk will check it.",
    clarify: "Please confirm the proposed change, or tell me what to change.",
    reminder: "Just checking whether you still need help with your delivery. Please reply when convenient."
  },
  hinglish: {
    greeting: "Hi! Delivery mein kaise madad karun?",
    checkIn: "Main theek hoon, poochhne ke liye shukriya! 👋",
    identity: "Main Dellivery Assist hoon, is shipment ka delivery assistant. Main dobara delivery arrange karne ya address theek karne mein madad kar sakta hoon.",
    introGreeting: "Hi {name} 👋 Delivery mein kaise madad karun?",
    thanks: "Koi baat nahi! Delivery ke liye aur madad chahiye toh bata dein.",
    goodbye: "Theek hai, bye! Delivery ke liye madad chahiye toh yahin message karein.",
    unreachable: "Aapki delivery complete nahi ho paayi. Kis din aur kis slot mein aayein, subah, dopahar ya shaam?",
    future: "Delivery kis din chahiye? Subah, dopahar ya shaam ka slot bata dein.",
    address: "House ya flat number, street, landmark, city aur 6 digit pincode bhej dein.",
    refused: "Kya dobara delivery chahiye, ya shipment return kar dein?",
    cod: "Cash convenient nahi hai toh prepaid payment link mangwa sakte hain. Prepaid chahiye ya dobara delivery?",
    schedule: "Kya delivery {date}, {slot} ke liye schedule kar doon?",
    addressConfirm: "Kya yeh address sahi hai: {line1}, {landmark} ke paas, {city}, {pincode}?",
    prepaid: "Kya shipment prepaid karke payment link request kar doon?",
    rto: "Kya is shipment ko return kar dein?",
    date: "Aaj se 3 din ke andar, Sunday ke alawa, din aur subah, dopahar ya shaam ka slot bata dein.",
    choosePin: "Is delivery ka sahi pincode kaunsa hai?",
    pin: "Pincode adhura hai ya service available nahi hai. Sahi 6 digit pincode bhej dein.",
    details: "Confirm karne ke liye baaki delivery details bhej dein.",
    opt: "Aap opt out ho gaye hain. Ab aur messages nahi bhejenge.",
    close: "Pareshani ke liye maaf kijiye. Yeh chat band kar raha hoon. Zarurat ho toh Dellivery desk se baat karein.",
    redirect: "Main sirf is shipment ki delivery se jude sawaalon mein madad kar sakta hoon.",
    handoff: "Aapki order ki problem team ko bhej di hai. Hamari team jaldi aapse contact karegi.",
    promise: "Refund, discount ya free delivery offer nahi kar sakte. Dobara attempt ya return mein madad kar sakte hain.",
    done: "Aapka update record ho gaya hai.",
    paid: "Payment link ki request ho gayi hai. Dellivery link bhejega, phir aap online pay kar sakte hain.",
    failed: "Update abhi confirm nahi hua. Dellivery desk ise check karega.",
    clarify: "Kya yeh change confirm hai? Agar kuch badalna hai toh bata dein.",
    reminder: "Delivery ke liye madad chahiye toh jab convenient ho reply kar dein."
  },
  hi: {
    greeting: "नमस्ते! डिलीवरी में कैसे मदद करूँ?",
    checkIn: "मैं ठीक हूँ, पूछने के लिए शुक्रिया! 👋",
    identity: "मैं डेलिवरी असिस्ट हूँ, इस पार्सल का डिलीवरी सहायक। मैं दोबारा डिलीवरी तय करने या पता ठीक करने में आपकी मदद कर सकता हूँ।",
    introGreeting: "नमस्ते {name} 👋 डिलीवरी में कैसे मदद करूँ?",
    thanks: "कोई बात नहीं! डिलीवरी में और मदद चाहिए तो बताइए।",
    goodbye: "ठीक है, नमस्ते! डिलीवरी में मदद चाहिए तो यहाँ संदेश भेजें।",
    unreachable: "आपकी डिलीवरी पूरी नहीं हो सकी। किस दिन और किस समय आएँ, सुबह, दोपहर या शाम?",
    future: "डिलीवरी किस दिन चाहिए? सुबह, दोपहर या शाम का समय बताइए।",
    address: "कृपया घर या फ्लैट नंबर, गली, पहचान की जगह, शहर और छह अंकों का पिनकोड बताइए।",
    refused: "क्या दोबारा डिलीवरी चाहिए या शिपमेंट वापस भेज दें?",
    cod: "यदि नकद देना सुविधाजनक नहीं है तो प्रीपेड भुगतान लिंक मँगवा सकते हैं। क्या आप यह चाहेंगे?",
    schedule: "क्या {date} को {slot} में डिलीवरी तय कर दूँ?",
    addressConfirm: "कृपया पता सही होने की पुष्टि करें। {line1}, {landmark} के पास, {city}, {pincode}।",
    prepaid: "क्या शिपमेंट प्रीपेड करके भुगतान लिंक का अनुरोध कर दूँ?",
    rto: "क्या यह शिपमेंट वापस भेजने के लिए दर्ज कर दूँ?",
    date: "आज से अगले तीन दिनों में रविवार छोड़कर कोई दिन और सुबह, दोपहर या शाम का समय बताइए।",
    choosePin: "इस डिलीवरी का सही पिनकोड कौन सा है?",
    pin: "पिनकोड अधूरा है या सेवा उपलब्ध नहीं है। सही छह अंकों का पिनकोड बताइए।",
    details: "पुष्टि के लिए बाकी डिलीवरी विवरण बताइए।",
    opt: "आपके लिए संदेश बंद कर दिए गए हैं। अब और संदेश नहीं भेजेंगे।",
    close: "असुविधा के लिए क्षमा करें। यह बातचीत बंद कर रहे हैं। ज़रूरत हो तो डेलिवरी डेस्क से संपर्क करें।",
    redirect: "मैं सिर्फ़ इस शिपमेंट की डिलीवरी से जुड़े सवालों में मदद कर सकता हूँ।",
    handoff: "आपके ऑर्डर की समस्या हमारी टीम को भेज दी गई है। टीम जल्द आपसे संपर्क करेगी।",
    promise: "मैं रिफंड, छूट या मुफ़्त डिलीवरी का वादा नहीं कर सकता। दोबारा प्रयास या वापसी में मदद कर सकता हूँ।",
    done: "आपका अनुरोध दर्ज हो गया है।",
    paid: "भुगतान लिंक का अनुरोध दर्ज हो गया है। डेलिवरी लिंक भेजेगा, फिर आप ऑनलाइन भुगतान कर सकते हैं।",
    failed: "अभी अपडेट की पुष्टि नहीं हो सकी। डेलिवरी डेस्क इसकी जाँच करेगा।",
    clarify: "कृपया बदलाव की पुष्टि करें या बताइए क्या बदलना है।",
    reminder: "डिलीवरी में मदद चाहिए तो सुविधानुसार जवाब दीजिए।"
  },
  ta: {
    greeting: "வணக்கம்! டெலிவரிக்கு எப்படி உதவலாம்?",
    checkIn: "நன்றாக இருக்கிறேன், கேட்டதற்கு நன்றி! 👋",
    identity: "நான் டெலிவரி அசிஸ்ட், இந்தப் பார்சலுக்கான உதவியாளர். மீண்டும் டெலிவரி செய்ய நேரம் தேர்வு செய்யவும் முகவரியைத் திருத்தவும் உதவ முடியும்.",
    introGreeting: "வணக்கம் {name} 👋 டெலிவரிக்கு எப்படி உதவலாம்?",
    thanks: "பரவாயில்லை! டெலிவரிக்கு மேலும் உதவி தேவைப்பட்டால் சொல்லுங்கள்.",
    goodbye: "சரி, வணக்கம்! டெலிவரிக்கு உதவி தேவைப்பட்டால் இங்கே செய்தி அனுப்புங்கள்.",
    unreachable: "உங்கள் டெலிவரியை முடிக்க முடியவில்லை. எந்த நாள், காலை, மதியம் அல்லது மாலை நேரம் உங்களுக்கு வசதியாக இருக்கும்?",
    future: "எந்த நாள் டெலிவரி வேண்டும்? காலை, மதியம் அல்லது மாலை நேரத்தைக் கூறுங்கள்.",
    address: "வீட்டு எண், தெரு, அருகிலுள்ள அடையாளம், நகரம் மற்றும் ஆறு இலக்க பின்கோடு சொல்லுங்கள்.",
    refused: "மீண்டும் டெலிவரி வேண்டுமா அல்லது பார்சலைத் திருப்பி அனுப்பலாமா?",
    cod: "பணம் கையில் இல்லையெனில் முன்பணம் செலுத்தும் இணைப்பைக் கோரலாம். அது வேண்டுமா அல்லது மீண்டும் டெலிவரி வேண்டுமா?",
    schedule: "{date} அன்று {slot} டெலிவரி செய்ய ஏற்பாடு செய்யலாமா?",
    addressConfirm: "இந்த முகவரி சரியா? {line1}, {landmark} அருகில், {city}, {pincode}.",
    prepaid: "பார்சலை முன்பண முறைக்கு மாற்றி கட்டண இணைப்பைக் கோரலாமா?",
    rto: "இந்தப் பார்சலைத் திருப்பி அனுப்ப பதிவு செய்யலாமா?",
    date: "இன்று முதல் மூன்று நாட்களுக்குள் ஞாயிறு தவிர ஒரு நாளையும் காலை, மதியம் அல்லது மாலை நேரத்தையும் கூறுங்கள்.",
    choosePin: "இந்த டெலிவரிக்கு எது சரியான பின்கோடு?",
    pin: "பின்கோடு முழுமையாக இல்லை அல்லது சேவை கிடைக்கவில்லை. சரியான ஆறு இலக்க பின்கோடு சொல்லுங்கள்.",
    details: "உறுதி செய்ய மீதமுள்ள டெலிவரி விவரங்களைக் கூறுங்கள்.",
    opt: "உங்கள் விருப்பப்படி செய்திகள் நிறுத்தப்பட்டன. இனி செய்தி அனுப்பமாட்டோம்.",
    close: "சிரமத்திற்கு மன்னிக்கவும். இந்த உரையாடலை முடிக்கிறோம். உதவிக்கு டெலிவரி குழுவைத் தொடர்புகொள்ளலாம்.",
    redirect: "இந்தப் பார்சலின் டெலிவரி தொடர்பான கேள்விகளுக்கு மட்டுமே என்னால் உதவ முடியும்.",
    handoff: "உங்கள் ஆர்டர் பிரச்சினையை எங்கள் குழுவிற்கு அனுப்பியுள்ளோம். குழு விரைவில் உங்களைத் தொடர்புகொள்ளும்.",
    promise: "பணத்தைத் திருப்பித் தருவதாகவோ தள்ளுபடி அல்லது இலவச டெலிவரி தருவதாகவோ உறுதி கூற முடியாது. மீண்டும் முயற்சி அல்லது திருப்பி அனுப்ப உதவலாம்.",
    done: "உங்கள் கோரிக்கை பதிவு செய்யப்பட்டது.",
    paid: "கட்டண இணைப்பைக் கேட்டுள்ளோம். டெலிவரி குழு அனுப்பும் இணைப்பைப் பயன்படுத்தி ஆன்லைனில் செலுத்தலாம்.",
    failed: "மாற்றத்தை இன்னும் உறுதிசெய்ய முடியவில்லை. டெலிவரி குழு சரிபார்க்கும்.",
    clarify: "மாற்றத்தை உறுதிசெய்யுங்கள் அல்லது என்ன மாற்ற வேண்டும் என்று கூறுங்கள்.",
    reminder: "டெலிவரிக்கு உதவி வேண்டுமெனில் வசதியான நேரத்தில் பதிலளியுங்கள்."
  }
} as const;
type MessageKey = keyof typeof messages.en;
const slots: Record<Language, Record<Slot, string>> = {
  en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
  hinglish: { morning: "subah", afternoon: "dopahar", evening: "shaam" },
  hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
  ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" }
};
export function say(language: Language, key: MessageKey, values: Record<string, string> = {}) {
  return messages[language][key].replace(/\{(\w+)\}/g, (_, name: string) =>
    name === "slot" && values[name] ? slots[language][values[name] as Slot] : values[name] ?? "");
}
