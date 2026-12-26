/**
 * evaluator.js — Heuristic faithfulness checker for LLM outputs.
 *
 * Given a source text and a model output (summary / answer / rewrite),
 * flag likely hallucinations without calling any model:
 *  - numbers in the output that do not appear in the source
 *    (250.0 = 250, ٢٥٠٫٥ = 250.5, but -5 ≠ 5 and 45% ≠ 45)
 *  - named entities (capitalised Latin sequences, quoted strings) absent
 *    from the source, checked by *token-set membership* on stemmed
 *    tokens — never substring, so "AI" is not supported by "said",
 *    "data" is not supported by "database", "York" not by "Yorkshire"
 *  - key terms from the source that the output dropped entirely
 *    (stemming folds ال- prefixes and possessive suffixes, so
 *    أرباحها ≈ أرباح and الموظفين ≈ موظف)
 *  - negation flips: negation tokens added or dropped vs the source
 *  - suspicious length ratio (output >2× source caps the grade)
 *
 * This is a transparent heuristic baseline — the kind of cheap check you
 * run before/alongside an LLM-as-judge — not a semantic entailment model.
 * It cannot detect paraphrased falsehoods with no new numbers/entities.
 */

import { normalizeArabic, tokenize } from "./dialect.js";

// Stopwords are written in natural spelling and folded through
// normalizeArabic below, exactly like the tokens they are compared with
// (إلى → الى, أيضاً → ايضا, …). Writing pre-folded forms by hand is how
// entries silently stop matching.
const STOPWORD_LIST = [
  // Arabic function words
  "في", "من", "إلى", "على", "عن", "مع", "ما", "لا", "لم", "لن", "أن", "إن",
  "إنما", "هو", "هي", "هم", "نحن", "أنت", "هذا", "هذه", "ذلك", "تلك",
  "الذي", "التي", "الذين", "كان", "كانت", "يكون", "تكون", "بعد", "قبل",
  "بين", "عند", "لدى", "غير", "كل", "أي", "ذو", "ذات", "نحو", "حتى",
  "إذا", "لو", "لكن", "بل", "أو", "أم", "ثم", "قد", "لقد", "سوف", "ليس",
  "ليست", "خلال", "عام", "سنة", "سنوات", "أيضا", "كما", "حيث", "عندما",
  "بينما", "لذلك", "بالتالي", "وفق", "حسب", "عبر",
  "نفس", "أخرى", "آخر", "جدا", "أكثر", "أقل",
  "عليه", "عليها", "فيه", "فيها", "منه", "منها", "إليه", "إليها",
  "به", "بها", "له", "لها", "وقال", "قالت", "قال", "وأن", "وإن", "وهو", "وهي",
  // English function words
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "with",
  "is", "are", "was", "were", "be", "been", "it", "its", "this", "that",
  "as", "at", "by", "from", "has", "have", "had", "not", "but", "they",
  "their", "he", "she", "we", "you", "i", "during", "year", "years",
  "also", "said", "says", "according", "however", "will", "would", "more",
  "than", "then", "into", "over", "after", "before", "between", "about",
  "there", "these", "those", "which", "while", "per", "via", "new",
];
const STOPWORDS = new Set(
  STOPWORD_LIST.map((w) => normalizeArabic(w).toLowerCase())
);

/**
 * Light stemming for token-set membership: strip leading clitics
 * (وال/بال/فال/كال/لل/ال and single و/ف), possessive suffixes
 * (ها/هم/هن/نا/كم/كن/ه/ي) and plural ين/ون, so أرباحها ≈ أرباح,
 * الشركة ≈ شركه, الموظفين ≈ موظف. Applied identically to source and
 * output, so consistency matters more than linguistic purity.
 */
// Words whose opening و/ف is a root letter, not a clitic, and English
// words whose final -s is not a plural. Without this guard the stemmer
// collides وزير→زير, وردة→ردة, الوالي→الي and news→new, so unrelated
// tokens support each other. Folded forms (ة→ه).
const STEM_EXCEPTIONS = new Set([
  "وزير", "وزراء", "وزاره", "ورده", "ورد", "والي", "والدي", "والده",
  "والد", "والدتي", "ورقه", "وظيفه", "وحده", "وسيله", "وزارات",
  "news", "series", "species", "lens", "status", "analysis", "business",
]);

export function stemToken(token) {
  let t = normalizeArabic(token).toLowerCase();
  if (STEM_EXCEPTIONS.has(t)) return t;
  if (/^[a-z]+$/.test(t)) {
    if (t.length > 4 && t.endsWith("ies")) t = `${t.slice(0, -3)}y`;
    else if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
    else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    return t;
  }
  // Leading clitics / definite article (longest first, repeat once).
  // Definite clitics (وال/فال/بال/كال/لل) need a ≥3-letter remainder,
  // and stripping stops at an exception word (الوزير → وزير, not زير;
  // الوالي → والي, not الي).
  for (let i = 0; i < 2; i += 1) {
    if (STEM_EXCEPTIONS.has(t)) break;
    const m = t.match(/^(وال|بال|فال|كال|لل|ال)/);
    if (m && t.length - m[1].length >= 3) { t = t.slice(m[1].length); continue; }
    if (/^[وف]/.test(t) && t.length >= 4) { t = t.slice(1); continue; }
    break;
  }
  // Possessive suffixes.
  const poss = t.match(/(هما|ها|هم|هن|كما|كم|كن|نا)$/);
  if (poss && t.length - poss[1].length >= 3) t = t.slice(0, -poss[1].length);
  else if (/[هي]$/.test(t) && t.length >= 6) t = t.slice(0, -1);
  // Sound masculine plural.
  if (/(ين|ون)$/.test(t) && t.length - 2 >= 4) t = t.slice(0, -2);
  return t;
}

/** Set of stemmed content tokens in a text (for membership checks). */
function stemmedTokenSet(text) {
  const set = new Set();
  for (const token of tokenize(text)) set.add(stemToken(token));
  return set;
}

/**
 * Extract numbers in canonical form, normalising Arabic-Indic digits,
 * thousand separators and the Arabic decimal separator (٫ U+066B).
 * Canonicalisation rules:
 *  - 250.0 → "250", 250.50 → "250.5" (trailing zeros dropped)
 *  - sign is identity: -5 ≠ 5 (a hyphen between digits, 2024-2025, is
 *    a range, not a sign)
 *  - percent is identity: 45% ≠ 45, but "18 بالمئة" = "50 بالمائة" =
 *    "50 في المئة" = "18%" = "18٪"
 *  - 1,250 / ١٬٢٥٠ / 1.250.000 are thousands-grouped → "1250"
 *  - decimal comma: 1,5 = 1.5 and 12,5% = 12.5% (a comma followed by
 *    1–2 digits; 1,250 with three digits stays thousands-grouped)
 *  - leading-dot decimals: .5% = 0.5% (so .5% vs 5% is a 10× change
 *    and is flagged, not silently read as 5%)
 *  - a single dot with three digits (1.250) is read as a decimal
 *    (1.25), the common convention in Arabic/European financial text
 *    using ٫ for decimals is ambiguous here; documented limitation.
 */
export function extractNumbers(text) {
  const folded = String(text ?? "")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/\u066B/g, ".") // Arabic decimal separator ٫
    .replace(/\u066C/g, ",") // Arabic thousands separator ٬
    .replace(/\u066A/g, "%") // Arabic percent ٪
    .replace(/\u2212/g, "-"); // minus sign −
  // Alternation order matters: thousands-grouped first, then decimal
  // comma (1,5), then plain/decimal-dot, then leading-dot (.5). If the
  // plain alternative came before decimal comma, "1,5" would extract
  // as "1" and "5".
  const pattern =
    /(?<![\dA-Za-z.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?%?|(?<![\dA-Za-z.])-?\d{1,3}(?:\.\d{3}){2,}(?:,\d+)?%?|(?<![\dA-Za-z.])-?\d+,\d{1,2}%?(?!\d)|(?<![\dA-Za-z.])-?\d+(?:\.\d+)?%?|(?<![\dA-Za-z])-?\.\d+%?/g;
  const out = [];
  for (const m of folded.matchAll(pattern)) {
    let raw = m[0];
    // "18 بالمئة" / "50 بالمائة" / "50 في المئة" / "18 percent" all
    // count as percent numbers. Compared folded: بالمائة→بالمايه,
    // بالمئة→بالميه, في المئة→في الميه, في المائة→في المايه.
    const after = folded.slice(m.index + raw.length, m.index + raw.length + 24);
    const percentWord =
      /^\s*(?:بالمايه|بالميه|في\s+الميه|في\s+المايه|percent\b)/.test(normalizeArabic(after));
    let percent = raw.endsWith("%") || percentWord;
    raw = raw.replace(/%$/, "");
    let value;
    if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(raw)) {
      value = Number(raw.replace(/,/g, ""));
    } else if (/^-?\d{1,3}(\.\d{3}){2,}(,\d+)?$/.test(raw)) {
      value = Number(raw.replace(/\./g, "").replace(",", "."));
    } else if (/^-?\d+,\d{1,2}$/.test(raw)) {
      value = Number(raw.replace(",", "."));
    } else {
      value = Number(raw);
    }
    if (!Number.isFinite(value)) continue;
    // Canonical: integers without ".0", decimals without trailing zeros.
    const canonical = Number.isInteger(value)
      ? String(value)
      : String(Math.round(value * 1e10) / 1e10);
    out.push(percent ? `${canonical}%` : canonical);
  }
  return out;
}

/**
 * Extract candidate named entities:
 *  - quoted strings in «…», "…", '…', “…” and ‘…’
 *  - capitalised Latin sequences ("New York")
 *  - acronyms ("API", "AI")
 * Sentence-initial capitalisation is a known false-positive source; the
 * source-membership check (token-set, not substring) filters most.
 */
export function extractEntities(text) {
  const raw = String(text ?? "");
  const entities = new Set();

  const quotePairs = [
    /«([^«»]{2,60})»/g,
    /"([^"]{2,60})"/g,
    /“([^“”]{2,60})”/g,
    /‘([^‘’]{2,60})’/g,
    /'([^']{2,60})'/g,
  ];
  for (const pattern of quotePairs) {
    for (const m of raw.matchAll(pattern)) entities.add(m[1].trim());
  }
  for (const m of raw.matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g)) {
    const value = m[0].trim();
    if (!value.includes(" ") && STOPWORDS.has(value.toLowerCase())) continue;
    entities.add(value);
  }
  for (const m of raw.matchAll(/\b[A-Z]{2,}\b/g)) entities.add(m[0]);
  return [...entities];
}

/**
 * Content terms of a text: stemmed, length>=3, non-stopword, deduplicated
 * by stem, frequency-ranked. Default keeps up to 40 terms — effectively
 * all content terms of a typical source paragraph, rather than an
 * arbitrary top-12 that a faithful summary is then punished for missing.
 */
export function keyTerms(text, limit = 40) {
  const freq = new Map();
  for (const token of tokenize(text)) {
    const raw = token.toLowerCase();
    if (/^[\d\u0660-\u0669\u06F0-\u06F9]/.test(raw)) continue;
    const stem = stemToken(raw);
    if (stem.length < 3 || STOPWORDS.has(raw) || STOPWORDS.has(stem)) continue;
    freq.set(stem, (freq.get(stem) ?? 0) + 1);
  }
  return [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([term]) => term);
}

// Negation tokens (folded). غير (غير قانوني = illegal) and عدم
// (عدم وجود = absence) are negation-bearing and included. ما is handled
// separately below: it negates verbs (ما نجح = did not succeed) but is
// also a relative/interrogative pronoun (ما هو، ما حدث…), so it only
// counts in verb-negating position.
const NEGATION_TOKENS = new Set(
  ["لا", "لم", "لن", "ليس", "ليست", "مش", "مو", "مفيش", "بدون", "دون",
   "غير", "عدم",
   "not", "no", "never", "without", "cannot", "n't", "neither", "none",
   "nothing", "nobody", "nowhere"]
    .map((w) => normalizeArabic(w).toLowerCase())
);

// ما followed by one of these is relative/interrogative/exceptive, not
// verb negation: ما هو، ما هذا، ما يلي، ما عدا، ما بين، ما بعد…
const MA_NON_NEGATING_NEXT = new Set(
  ["هو", "هي", "هذا", "هذه", "ذلك", "الذي", "التي", "يلي", "عدا",
   "بين", "بعد", "قبل", "دام", "زال", "شاء", "اسم", "اسمك", "رأيك"]
    .map((w) => normalizeArabic(w))
);
// …and ما preceded by one of these is a conjunction (كل ما، بعد ما).
const MA_NON_NEGATING_PREV = new Set(
  ["كل", "بعد", "قبل", "عند", "حين", "مثل", "كما"].map((w) => normalizeArabic(w))
);

function negationTokensIn(text) {
  const found = new Set();
  const raw = String(text ?? "");
  const lower = raw.toLowerCase();
  if (/n['’]t\b/.test(lower)) found.add("n't");
  const tokens = tokenize(raw).map((t) => normalizeArabic(t).toLowerCase());
  tokens.forEach((t, i) => {
    // غير ذلك / غير ما / غير أن = "other than…", not negation;
    // غير قانوني / غير ممكن is. (غيره/غيرها are different tokens.)
    const ghayrNonNegating =
      t === "غير" && ["ذلك", "هذا", "هذه", "ما", "ان", "أن"].includes(tokens[i + 1]);
    if (NEGATION_TOKENS.has(t) && !ghayrNonNegating) found.add(t);
    // Clitic-prefixed negation: ولم / فلا / وليس / وغير…
    const stripped = t.replace(/^[وف]/, "");
    if (stripped !== t && NEGATION_TOKENS.has(stripped)) found.add(stripped);
    if (t === "ما" || stripped === "ما") {
      const next = tokens[i + 1];
      const prev = tokens[i - 1];
      const interrogativeStart = i === 0 && /[؟?]/.test(raw);
      if (
        next && !MA_NON_NEGATING_NEXT.has(next) &&
        !MA_NON_NEGATING_PREV.has(prev) && !interrogativeStart
      ) {
        found.add("ما");
      }
    }
  });
  return found;
}

/**
 * Evaluate an LLM output against its source.
 * @returns {{
 *   status:'ok'|'empty-source'|'empty-output', score:number,
 *   grade:'strong'|'acceptable'|'risky'|'poor',
 *   unsupportedNumbers:string[], unsupportedEntities:string[],
 *   missingKeyTerms:string[], coveredKeyTerms:string[],
 *   negationMismatch:{added:string[],dropped:string[]},
 *   lengthRatio:number, breakdown:Record<string,number>, notes:string[]
 * }}
 */
export function evaluateOutput(source, output) {
  const src = String(source ?? "");
  const out = String(output ?? "");
  const base = {
    unsupportedNumbers: [], unsupportedEntities: [],
    missingKeyTerms: [], coveredKeyTerms: [],
    negationMismatch: { added: [], dropped: [] },
    lengthRatio: 0,
    breakdown: { numbers: 0, entities: 0, coverage: 0, length: 0, negation: 0 },
    notes: [],
  };
  // Punctuation-only text has no tokens and counts as empty: there is
  // nothing to check against / no output to check.
  if (!src.trim() || tokenize(src).length === 0) {
    return { ...base, status: "empty-source", score: 0, grade: "poor",
      notes: ["Source text is empty — nothing to check the output against."] };
  }
  if (!out.trim() || tokenize(out).length === 0) {
    return { ...base, status: "empty-output", score: 0, grade: "poor",
      notes: ["Model output is empty."] };
  }

  const srcStems = stemmedTokenSet(src);
  const outStems = stemmedTokenSet(out);

  // --- Unsupported numbers -------------------------------------------------
  const srcNumbers = new Set(extractNumbers(src));
  const outNumbers = extractNumbers(out);
  const unsupportedNumbers = [...new Set(outNumbers.filter((n) => !srcNumbers.has(n)))];

  // --- Unsupported entities (token-set membership, never substring) -------
  const unsupportedEntities = extractEntities(out).filter((entity) => {
    const entityStems = tokenize(entity)
      .map((t) => stemToken(t))
      .filter((t) => t.length >= 2);
    if (!entityStems.length) return false;
    // Every content token of the entity must appear (stemmed) in source.
    return !entityStems.every((t) => srcStems.has(t));
  });

  // --- Key-term coverage ----------------------------------------------------
  const terms = keyTerms(src);
  const coveredKeyTerms = terms.filter((t) => outStems.has(t));
  const missingKeyTerms = terms.filter((t) => !outStems.has(t));
  const coverage = terms.length ? coveredKeyTerms.length / terms.length : 1;

  // --- Negation flip (presence-based, not token-identity) -------------------
  // Rephrasing one negation as another is not a flip: لا→لم, بدون→دون,
  // ليس→لا توجد, "does not"→"never", "cannot"→"can't" must not flag.
  // Only a change in whether negation is present at all flags; the
  // tokens on the side that has negation are reported for explanation.
  const srcNeg = negationTokensIn(src);
  const outNeg = negationTokensIn(out);
  const negationMismatch = {
    added: srcNeg.size === 0 && outNeg.size > 0 ? [...outNeg] : [],
    dropped: outNeg.size === 0 && srcNeg.size > 0 ? [...srcNeg] : [],
  };
  const negationFlipped = negationMismatch.added.length > 0 || negationMismatch.dropped.length > 0;

  // --- Length ratio ----------------------------------------------------------
  const srcTokens = tokenize(src).length || 1;
  const outTokens = tokenize(out).length;
  const lengthRatio = Math.round((outTokens / srcTokens) * 1000) / 1000;

  // --- Scoring (transparent, additive deductions from 100) ------------------
  const numberPenalty = Math.min(36, unsupportedNumbers.length * 12);
  const entityPenalty = Math.min(30, unsupportedEntities.length * 10);
  const coveragePenalty = Math.round((1 - coverage) * 25);
  const negationPenalty = negationFlipped ? 15 : 0;
  let lengthPenalty = 0;
  if (lengthRatio > 1) lengthPenalty = Math.min(20, Math.round((lengthRatio - 1) * 10));
  else if (lengthRatio < 0.05 && srcTokens > 40) lengthPenalty = 5;

  let score = Math.max(0, Math.min(100,
    100 - numberPenalty - entityPenalty - coveragePenalty - lengthPenalty - negationPenalty));
  // An output more than twice the source length is not a summary of it,
  // however clean its numbers: cap score/grade at "risky" territory.
  const lengthCapped = lengthRatio > 2;
  if (lengthCapped) score = Math.min(score, 64);
  const grade = score >= 85 ? "strong" : score >= 65 ? "acceptable"
    : score >= 40 ? "risky" : "poor";

  const notes = [];
  if (unsupportedNumbers.length)
    notes.push(`${unsupportedNumbers.length} number(s) in the output do not appear in the source — verify each one.`);
  if (unsupportedEntities.length)
    notes.push(`${unsupportedEntities.length} named entit${unsupportedEntities.length === 1 ? "y" : "ies"} in the output not found in the source.`);
  if (negationMismatch.added.length)
    notes.push(`Output introduces negation (${negationMismatch.added.join(", ")}) absent from the source — possible meaning flip.`);
  if (negationMismatch.dropped.length)
    notes.push(`Output drops source negation (${negationMismatch.dropped.join(", ")}) — possible meaning flip.`);
  if (missingKeyTerms.length)
    notes.push(`Output drops ${missingKeyTerms.length} of ${terms.length} key source terms.`);
  if (lengthCapped)
    notes.push(`Output is ${lengthRatio}× the source length (>2×) — grade capped at risky; check for added, unsupported detail.`);
  else if (lengthRatio > 1)
    notes.push("Output is longer than the source — check for added, unsupported detail.");
  if (!notes.length)
    notes.push("No heuristic red flags: numbers and entities are supported and key terms are covered. This does not prove semantic correctness.");

  return {
    status: "ok", score, grade,
    unsupportedNumbers, unsupportedEntities,
    missingKeyTerms, coveredKeyTerms, negationMismatch, lengthRatio,
    breakdown: {
      numbers: -numberPenalty || 0, entities: -entityPenalty || 0,
      coverage: -coveragePenalty || 0, length: -lengthPenalty || 0,
      negation: -negationPenalty || 0,
    },
    notes,
  };
}
