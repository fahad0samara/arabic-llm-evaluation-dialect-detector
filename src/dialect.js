/**
 * dialect.js — Lexical (heuristic) Arabic dialect detector.
 *
 * This is NOT a trained ML model. It scores text against curated marker
 * lexicons for five varieties: Levantine, Egyptian, Gulf, Maghrebi and
 * Modern Standard Arabic (MSA). Every score is explainable: the markers
 * that fired are returned as evidence.
 *
 * Design notes:
 * - Normalisation folds common orthographic variants (hamza forms, teh
 *   marbuta, alef maksura, tatweel, diacritics) so "إزيك" and "ازيك" match.
 * - Markers carry weights: highly distinctive words (e.g. Egyptian "كده")
 *   outweigh shared colloquial words.
 * - Pan-Arab function words (في، من، على، مع، بعد، قبل، عن…) occur in every
 *   variety, so they carry only 0.25 weight for MSA, and MSA can only win
 *   when at least one *distinctive* MSA marker (الذي، لقد، سوف، بالتالي…)
 *   is present. A colloquial sentence full of prepositions must not be
 *   classified as MSA.
 * - Leading clitics are stripped when the bare token does not match:
 *   وعايز → عايز, وكده → كده, بالشغل-style prefixes (وال/بال/فال/كال/لل/و/ف).
 *   Exact matches always win first, so بدي (Levantine) is never re-read
 *   as ب + دي (Egyptian). Stripping is guarded against over-stripping
 *   ordinary words whose first letters only *look* like clitics:
 *   والدي (my father) must not fire Egyptian دي, وراه (behind him) must
 *   not fire Maghrebi راه, وعم (and uncle) must not fire Levantine عم.
 *   An exception list covers such surface forms, and definite-article
 *   clitics (وال/فال/بال/كال/لل) require a remainder of ≥3 letters.
 *   Evidence chips show the surface token as written (وعايز), with the
 *   matched marker available alongside it.
 * - Exact ties are reported as `status: "ambiguous"` with the tied
 *   dialects listed, instead of silently picking the first.
 * - Confidence is the winner's share of total evidence, tempered by
 *   evidence volume AND by how many *distinct* markers support it, so
 *   repeating one word (كده ×50) cannot manufacture high confidence.
 * - Iraqi, Sudanese, Yemeni and Libyan Arabic are NOT covered; text in
 *   those varieties will be forced into the nearest of the five classes
 *   or reported as ambiguous/no-signal.
 */

export const DIALECTS = [
  { id: "levantine", label: "Levantine", labelAr: "شامي" },
  { id: "egyptian", label: "Egyptian", labelAr: "مصري" },
  { id: "gulf", label: "Gulf", labelAr: "خليجي" },
  { id: "maghrebi", label: "Maghrebi", labelAr: "مغاربي" },
  { id: "msa", label: "Modern Standard Arabic", labelAr: "فصحى" },
];

/**
 * Marker lexicons. Keys are stored pre-normalised (see normalizeArabic).
 * Weight: 3 = highly distinctive, 2 = strong, 1 = weak/shared,
 * 0.25–0.5 = pan-Arab function words that barely discriminate.
 */
const LEXICONS = {
  levantine: {
    "شو": 3, "هلق": 3, "هيك": 3, "كتير": 2, "منيح": 3, "بدي": 3,
    "بدك": 2, "بدنا": 2, "رح": 2, "لسا": 2, "هلا": 2, "وين": 2,
    "ليش": 2, "كيفك": 2, "تمام": 1, "يعني": 1, "مش": 1, "مو": 1,
    "هاد": 2, "هاي": 2, "هدول": 3, "عنجد": 3, "بالمرة": 2, "شوي": 2,
    "ازا": 2, "كرمال": 3, "مشان": 2, "هلأ": 3, "بكرا": 1,
    "مبارح": 2, "يومين": 1, "زلمة": 2, "صبية": 2, "شباب": 1, "يسلمو": 2,
    "تكرم": 2, "عيوني": 1, "حبيبي": 1, "يلا": 1, "طيب": 1, "ماشي": 1,
    "قاعد": 1, "عم": 2, "عمب": 2, "بحب": 1, "بعرف": 1, "بشوف": 1,
  },
  egyptian: {
    "ازيك": 3, "عامل": 1, "ايه": 3, "كده": 3, "علشان": 3, "عشان": 3,
    "عايز": 3, "عاوز": 3, "دلوقتي": 3, "اوي": 3, "قوي": 0.5, "جدا": 0.5,
    "كمان": 1, "بس": 1, "مش": 1, "مفيش": 3, "فيه": 1, "ده": 2, "دي": 2,
    "دول": 2, "كدهو": 3, "ليه": 2, "ازاي": 3, "امتى": 2, "فين": 2,
    "مين": 1, "حاجة": 2, "حاجات": 2, "شوية": 2, "خالص": 2, "يعني": 1,
    "طيب": 1, "ماشي": 1, "يلا": 1, "بقى": 2, "لسه": 2, "اهو": 2,
    "كلام": 1, "ناس": 1, "راجل": 1, "ست": 1, "عيال": 2, "واد": 2,
    "بنت": 1, "جامد": 2, "حلو": 1, "وحش": 1, "مبسوط": 1, "زعلان": 1,
    "هروح": 2, "هعمل": 2, "هقول": 2, "بكره": 1, "امبارح": 2, "النهارده": 3,
  },
  gulf: {
    "شلونك": 3, "شخبارك": 3, "زين": 3, "وايد": 3, "چذي": 3, "كذا": 2,
    "ابغى": 3, "ابغي": 3, "ابي": 2, "تبي": 2, "يبي": 2, "ليش": 1,
    "وين": 1, "متى": 1, "شلون": 3, "عشان": 1, "علشان": 1, "بس": 1,
    "مو": 2, "مب": 3, "هالشي": 2, "هالشكل": 2, "الحين": 3, "الحينه": 3,
    "باجر": 3, "امس": 1, "عقب": 2, "دوم": 2, "ابدا": 1,
    "خوش": 3, "حيل": 3, "مره": 2, "مرا": 1, "ترا": 3, "ترى": 2,
    "عاد": 2, "اجل": 2, "يالله": 1, "هلا": 1, "حياك": 2,
    // NOTE: الله is deliberately NOT a Gulf marker — it is pan-Arab
    // (والله / فالله / الحمد لله occur in every variety).
    "يعطيك": 1, "العافيه": 2, "مبروك": 1, "انشالله": 1, "ماشالله": 1,
    "دش": 3, "طلع": 1, "راح": 1, "جا": 1, "سوى": 2, "يسوي": 2,
  },
  maghrebi: {
    "بزاف": 3, "شحال": 3, "كيفاش": 3, "علاش": 3, "واش": 3, "شنو": 2,
    "بغيت": 3, "بغا": 3, "خاصني": 3, "خصني": 3, "دابا": 3, "دروك": 3,
    "غادي": 3, "غاديين": 3, "مزيان": 3, "زوين": 3, "خايب": 2, "شوية": 1,
    "برشا": 3, "ياسر": 3, "توة": 3, "توا": 2, "هكا": 2, "هاكا": 2,
    "اش": 2, "اشنو": 3, "فين": 1, "منين": 2, "وقتاش": 3,
    "حيت": 3, "حيتاش": 3, "باش": 3, "ديال": 3, "ديالي": 3, "نتاع": 3,
    "صاحبي": 1, "خويا": 2, "اختي": 1, "لاباس": 3, "بخير": 1, "الحمد": 1,
    "راني": 3, "راك": 2, "راه": 2, "ماكاش": 3, "ماكانش": 3, "كاين": 3,
    "كاينة": 3, "والو": 3, "صافي": 2, "واخا": 3, "ايوا": 2, "يالله": 1,
  },
  msa: {
    "الذي": 2, "التي": 2, "الذين": 2, "لقد": 2, "قد": 0.5, "سوف": 2,
    "لن": 0.5, "لم": 0.5, "ليس": 2, "ليست": 2, "كان": 0.5, "كانت": 0.5,
    "يكون": 0.5, "تكون": 0.5, "هذا": 0.5, "هذه": 0.5, "ذلك": 2, "تلك": 2,
    "هؤلاء": 2, "اولئك": 2, "حيث": 2, "اذ": 0.5, "اذا": 0.5, "لو": 0.5,
    "لكن": 0.5, "بل": 0.5, "غير": 0.5, "بين": 0.25, "لدى": 2, "نحو": 0.5,
    "وفقا": 3, "وفق": 2, "بناء": 0.5,
    // Pan-Arab function words: present in every dialect, near-zero signal.
    "على": 0.25, "الى": 0.25, "في": 0.25, "من": 0.25, "عن": 0.25,
    "مع": 0.25, "بعد": 0.25, "قبل": 0.25,
    "خلال": 0.5, "عبر": 0.5, "بينما": 2, "فيما": 2, "عندما": 2, "حينما": 2,
    "لذلك": 2, "بالتالي": 2, "اضافة": 1, "بالاضافة": 2, "علاوة": 2,
    "يعتبر": 2, "تعتبر": 2, "يعد": 2, "تمثل": 2, "يشكل": 2, "تشكل": 2,
    "اعلن": 2, "اعلنت": 2, "اكد": 2, "اوضح": 2, "اشار": 2, "ذكر": 1,
    "قال": 1, "قالت": 1, "حسب": 0.5, "نسبة": 1, "معدل": 1,
  },
};

/**
 * Distinctive MSA markers. MSA may only be reported as the winner when at
 * least one of these fires — function words alone never suffice.
 */
const DISTINCTIVE_MSA = new Set([
  "الذي", "التي", "الذين", "لقد", "سوف", "ليس", "ليست", "ذلك", "تلك",
  "هؤلاء", "اولئك", "حيث", "لدى", "وفقا", "وفق", "بينما", "فيما",
  "عندما", "حينما", "لذلك", "بالتالي", "بالاضافة", "علاوة", "يعتبر",
  "تعتبر", "يعد", "تمثل", "يشكل", "تشكل", "اعلن", "اعلنت", "اكد",
  "اوضح", "اشار",
]);

// Normalise lexicon keys once at load so authors can write natural
// spellings (ة/ى/إ…) while lookup uses folded forms.
for (const id of Object.keys(LEXICONS)) {
  const folded = {};
  for (const [word, weight] of Object.entries(LEXICONS[id])) {
    const key = normalizeArabic(word);
    folded[key] = Math.max(folded[key] ?? 0, weight);
  }
  LEXICONS[id] = folded;
}
const DISTINCTIVE_MSA_FOLDED = new Set(
  [...DISTINCTIVE_MSA].map((w) => normalizeArabic(w))
);

// Formal register cues (MSA / written style) vs informal cues.
const FORMAL_CUES = new Set([
  "الذي", "التي", "الذين", "لقد", "سوف", "ليس", "وفقا", "بالتالي",
  "لذلك", "بينما", "عندما", "حيث", "لدى", "يعتبر", "تعتبر", "اعلن",
  "اكد", "اوضح", "بالاضافة", "علاوة", "فيما", "حينما", "ذلك", "تلك",
]);
const INFORMAL_CUES = new Set([
  "شو", "هيك", "هلق", "كده", "عايز", "دلوقتي", "اوي", "بزاف", "دابا",
  "وايد", "شلونك", "ابغى", "الحين", "مش", "مو", "يلا", "طيب", "ماشي",
  "يعني", "بس", "كمان", "لسا", "لسه", "بقى", "هلا", "ازيك", "واش",
  "بدي", "بدك", "بدنا", "مفيش", "علشان", "عشان", "بغيت", "خاصني",
]);
// Fold cue sets the same way tokens are folded.
const foldSet = (set) => new Set([...set].map((w) => normalizeArabic(w)));
const FORMAL = foldSet(FORMAL_CUES);
const INFORMAL = foldSet(INFORMAL_CUES);

// Small English stopword / common-token set for code-switch detection.
const ENGLISH_TOKENS = new Set([
  "the", "and", "is", "are", "was", "were", "to", "of", "in", "on",
  "for", "with", "this", "that", "it", "i", "you", "we", "they", "he",
  "she", "a", "an", "but", "so", "if", "then", "ok", "okay", "yes",
  "no", "thanks", "thank", "please", "hello", "hi", "bye", "meeting",
  "email", "project", "team", "work", "job", "online",
]);

/** Fold orthographic variants so lexicon lookup is robust. */
export function normalizeArabic(text) {
  return String(text ?? "")
    .replace(/[\u064B-\u065F\u0670]/g, "") // diacritics (tashkeel)
    .replace(/\u0640/g, "") // tatweel
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .trim();
}

/**
 * Split text into word tokens. Arabic-Indic / Eastern digits (٠١٢٣، ۰۱۲۳)
 * are number tokens, never Arabic word tokens: an Arabic token must
 * contain at least one Arabic *letter*.
 */
export function tokenize(text) {
  const normalized = normalizeArabic(text);
  return (
    normalized.match(
      /[\d\u0660-\u0669\u06F0-\u06F9]+(?:[.,\u066B][\d\u0660-\u0669\u06F0-\u06F9]+)?|[\u0621-\u064A\u066E-\u06D3\u06D4-\u06ED\u06EE-\u06EF\u06FA-\u06FF]+|[A-Za-z]+/gu
    ) ?? []
  );
}

function isArabicToken(token) {
  // Require an Arabic letter; digits/punctuation in the Arabic block
  // (٠-٩, ٪, ٫…) do not make a token Arabic.
  return /[\u0621-\u064A\u066E-\u06D3\u06FA-\u06FF]/.test(token);
}
function isLatinToken(token) {
  return /^[A-Za-z]+$/.test(token);
}

// Leading clitic prefixes, longest first: والشغل / بالشغل / للشغل / وعايز / فكده.
// Definite-article clitics (وال/فال/بال/كال/لل) require a longer remainder
// (≥3 letters): والدي is "my father", not و+ال+دي, and والله/فالله must
// never reduce to a 2-letter marker. Single و/ف may leave 2 letters
// (وشو، ودي are real), subject to the exception list below.
const CLITIC_PREFIXES = [
  { prefix: "وال", minRest: 3 },
  { prefix: "بال", minRest: 3 },
  { prefix: "فال", minRest: 3 },
  { prefix: "كال", minRest: 3 },
  { prefix: "لل", minRest: 3 },
  { prefix: "و", minRest: 2 },
  { prefix: "ف", minRest: 2 },
];

/**
 * Surface forms that must never be clitic-stripped: ordinary (often
 * kinship / prepositional) words whose opening letters look like a
 * clitic + dialect marker. Written naturally, folded like tokens.
 *   والدي/والده/والدتي (father/mother)  ≠ و+ال+دي (Egyptian)
 *   والله/فالله                          ≠ Gulf (الله is pan-Arab)
 *   وراه/وراها/وراهم (behind him/her)    ≠ و+راه (Maghrebi)
 *   وراني/ورانا (behind me/us)           ≠ و+راني (Maghrebi)
 *   وعم/وعمي/وعمك (and uncle)            ≠ و+عم (Levantine)
 *   وابي/وابوي/وابوك (and my father)     ≠ و+ابي (Gulf "I want")
 */
const CLITIC_EXCEPTIONS = new Set(
  [
    "والدي", "والده", "والدتي", "والدته", "والد", "والدة", "والدين",
    "والله", "فالله", "بالله", "تالله",
    "وراه", "وراها", "وراهم", "وراهن", "وراك", "وراكم", "وراي",
    "وراني", "ورانا",
    "وعم", "وعمي", "وعمك", "وعمه", "وعمها", "وعمنا",
    "وابي", "وابوي", "وابوك", "وابوه", "وابونا",
    "فوالدي", "فوالده",
  ].map((w) => normalizeArabic(w))
);

/**
 * Variants of a token with leading clitics stripped (breadth-first, up to
 * two strips so وبالشغل-style stacks resolve). The bare token itself is
 * not included. Exception-listed surface forms yield no variants, and an
 * exception form reached mid-strip (فوالدي → والدي) is not stripped
 * further. Definite clitics require a ≥3-letter remainder.
 */
export function cliticVariants(token) {
  if (CLITIC_EXCEPTIONS.has(token)) return [];
  const seen = new Set([token]);
  const out = [];
  let frontier = [token];
  for (let depth = 0; depth < 2; depth += 1) {
    const next = [];
    for (const word of frontier) {
      if (CLITIC_EXCEPTIONS.has(word)) continue;
      for (const { prefix, minRest } of CLITIC_PREFIXES) {
        if (word.startsWith(prefix) && word.length - prefix.length >= minRest) {
          const rest = word.slice(prefix.length);
          if (!seen.has(rest)) {
            seen.add(rest);
            out.push(rest);
            next.push(rest);
          }
        }
      }
    }
    frontier = next;
  }
  return out;
}

function lexiconWeights(marker) {
  const weights = {};
  for (const { id } of DIALECTS) {
    const w = LEXICONS[id][marker];
    if (w) weights[id] = w;
  }
  return Object.keys(weights).length ? weights : null;
}

/**
 * Resolve a token to a lexicon marker. Exact match first; only if the
 * bare token matches nothing do we try clitic-stripped variants.
 * @returns {{marker:string, weights:Record<string,number>}|null}
 */
function resolveMarker(token) {
  const exact = lexiconWeights(token);
  if (exact) return { marker: token, weights: exact };
  for (const variant of cliticVariants(token)) {
    const weights = lexiconWeights(variant);
    if (weights) return { marker: variant, weights };
  }
  return null;
}

function cueKind(token) {
  if (FORMAL.has(token)) return "formal";
  if (INFORMAL.has(token)) return "informal";
  for (const variant of cliticVariants(token)) {
    if (FORMAL.has(variant)) return "formal";
    if (INFORMAL.has(variant)) return "informal";
  }
  return null;
}

/**
 * Detect dialect, register and code-switching.
 * @param {string} text
 * @returns {{
 *   status: 'ok'|'ambiguous'|'empty'|'too-short',
 *   top: string|null, tied: string[], confidence: number,
 *   scores: Record<string, number>,        // raw weighted scores
 *   shares: Record<string, number>,        // 0..1 share of evidence
 *   evidence: Record<string, string[]>,    // markers found per dialect
 *   evidenceDetails: Record<string, {surface:string, marker:string}[]>,
 *                                          // surface token as written +
 *                                          // marker it matched (chips
 *                                          // show the surface form)
 *   register: 'formal'|'informal'|'mixed'|'unknown',
 *   codeSwitching: { latinRatio:number, englishTokens:string[], detected:boolean },
 *   tokenCount:number, arabicTokenCount:number, message:string
 * }}
 */
export function detectDialect(text) {
  const raw = String(text ?? "");
  const tokens = tokenize(raw);
  const arabicTokens = tokens.filter(isArabicToken);
  const latinTokens = tokens.filter(isLatinToken);
  const lowerLatin = latinTokens.map((t) => t.toLowerCase());
  const englishTokens = [...new Set(lowerLatin.filter((t) => ENGLISH_TOKENS.has(t)))];
  const latinRatio = tokens.length ? latinTokens.length / tokens.length : 0;
  const codeSwitching = {
    latinRatio: round(latinRatio, 3),
    englishTokens,
    detected: latinTokens.length >= 2 && latinRatio >= 0.08,
  };

  const emptyResult = (status, message) => ({
    status, top: null, tied: [], confidence: 0,
    scores: Object.fromEntries(DIALECTS.map((d) => [d.id, 0])),
    shares: Object.fromEntries(DIALECTS.map((d) => [d.id, 0])),
    evidence: Object.fromEntries(DIALECTS.map((d) => [d.id, []])),
    evidenceDetails: Object.fromEntries(DIALECTS.map((d) => [d.id, []])),
    register: "unknown", codeSwitching,
    tokenCount: tokens.length, arabicTokenCount: arabicTokens.length, message,
  });

  if (!raw.trim() || tokens.length === 0) {
    return emptyResult("empty", "No text provided. Paste or type Arabic text to analyse.");
  }
  if (arabicTokens.length < 2) {
    if (latinTokens.length >= 2 && latinRatio >= 0.5) {
      return emptyResult(
        "too-short",
        "This looks like Latin-script text (possibly Arabizi / Franco-Arabic). " +
          "The detector only reads Arabic script — rewrite it in Arabic letters " +
          "(e.g. «عايز أروح» instead of \"3ayez aroo7\") and try again."
      );
    }
    return emptyResult(
      "too-short",
      "Too little Arabic text to judge dialect reliably — add a full sentence or two."
    );
  }

  const scores = {};
  const evidence = {};
  const evidenceDetails = {};
  for (const { id } of DIALECTS) {
    scores[id] = 0;
    evidence[id] = [];
    evidenceDetails[id] = [];
  }

  // Resolve tokens to markers (with clitic stripping), count marker
  // frequencies; repeated markers add diminishing value (sqrt) so
  // copy-pasting one word cannot dominate the result. The first surface
  // token seen for each marker is kept so evidence chips can show the
  // word as written (وعايز) rather than only the stripped marker (عايز).
  const markerFreq = new Map(); // marker -> {count, weights, surface}
  for (const token of arabicTokens) {
    const resolved = resolveMarker(token);
    if (!resolved) continue;
    const entry = markerFreq.get(resolved.marker) ??
      { count: 0, weights: resolved.weights, surface: token };
    entry.count += 1;
    markerFreq.set(resolved.marker, entry);
  }
  for (const [marker, { count, weights, surface }] of markerFreq) {
    for (const [id, weight] of Object.entries(weights)) {
      scores[id] += weight * Math.sqrt(count);
      evidence[id].push(marker);
      evidenceDetails[id].push({ surface, marker });
    }
  }

  const totalEvidence = Object.values(scores).reduce((a, b) => a + b, 0);
  const shares = {};
  for (const { id } of DIALECTS) {
    shares[id] = totalEvidence ? round(scores[id] / totalEvidence, 4) : 0;
  }

  // MSA is only eligible to win with a distinctive MSA marker present;
  // pan-Arab function words alone never make a text "MSA".
  const msaEligible = evidence.msa.some((m) => DISTINCTIVE_MSA_FOLDED.has(m));
  const eligible = DIALECTS.filter((d) => d.id !== "msa" || msaEligible);
  const ranked = [...eligible].sort((a, b) => scores[b.id] - scores[a.id]);
  const topScore = ranked.length ? scores[ranked[0].id] : 0;
  const tied = topScore > 0
    ? ranked.filter((d) => Math.abs(scores[d.id] - topScore) < 1e-9).map((d) => d.id)
    : [];
  const ambiguous = tied.length > 1;
  const top = !ambiguous && topScore > 0 ? ranked[0].id : null;

  // Confidence: winner share × evidence volume × distinct-marker factor.
  // One repeated marker (unique=1) caps the factor at 1/3, so كده ×50
  // stays low-confidence despite a large raw score.
  const winnerForConfidence = top ?? tied[0] ?? null;
  const uniqueMarkers = winnerForConfidence ? evidence[winnerForConfidence].length : 0;
  const evidenceFactor = totalEvidence / (totalEvidence + 4);
  const uniqueFactor = uniqueMarkers / (uniqueMarkers + 2);
  let confidence = winnerForConfidence
    ? shares[winnerForConfidence] * evidenceFactor * uniqueFactor
    : 0;
  if (ambiguous) confidence *= 0.5;
  confidence = round(confidence, 3);

  // Register from formal/informal cue balance (clitic-aware).
  let formal = 0, informal = 0;
  for (const t of arabicTokens) {
    const kind = cueKind(t);
    if (kind === "formal") formal += 1;
    else if (kind === "informal") informal += 1;
  }
  let register = "unknown";
  if (formal + informal > 0) {
    const ratio = formal / (formal + informal);
    register = ratio >= 0.7 ? "formal" : ratio <= 0.3 ? "informal" : "mixed";
  }

  const labelOf = (id) => DIALECTS.find((d) => d.id === id).label;
  let message;
  if (ambiguous) {
    message =
      `Ambiguous: ${tied.map(labelOf).join(" and ")} tie on marker evidence. ` +
      "Add more text, or the variety may be one this tool does not cover " +
      "(Iraqi, Sudanese, Yemeni and Libyan are not in the lexicons).";
  } else if (top) {
    message = `Most likely ${labelOf(top)} based on ${evidence[top].length} distinct marker(s).`;
  } else if (scores.msa > 0 && !msaEligible) {
    message =
      "Only pan-Arab function words fired (في، من، على…) with no distinctive " +
      "dialect or MSA markers — too generic to classify.";
  } else {
    message = "No dialect markers found — text may be neutral MSA or too generic to classify.";
  }
  if (latinRatio > 0.5) {
    message +=
      " Note: most tokens are Latin script (Arabizi/English); only the Arabic-script part was classified.";
  }

  return {
    status: ambiguous ? "ambiguous" : "ok",
    top,
    tied: ambiguous ? tied : [],
    confidence,
    scores: Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, round(v, 2)])),
    shares,
    evidence,
    evidenceDetails,
    register,
    codeSwitching,
    tokenCount: tokens.length,
    arabicTokenCount: arabicTokens.length,
    message,
  };
}

function round(n, places) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}
