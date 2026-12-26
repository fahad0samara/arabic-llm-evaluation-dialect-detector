import { test } from "node:test";
import assert from "node:assert/strict";
import { detectDialect, normalizeArabic, tokenize } from "../src/dialect.js";

test("empty input is handled gracefully", () => {
  const r = detectDialect("");
  assert.equal(r.status, "empty");
  assert.equal(r.top, null);
  assert.equal(r.confidence, 0);
});

test("whitespace-only and null-ish input do not throw", () => {
  assert.equal(detectDialect("   \n ").status, "empty");
  assert.equal(detectDialect(null).status, "empty");
  assert.equal(detectDialect(undefined).status, "empty");
});

test("very short Arabic text reports too-short", () => {
  const r = detectDialect("مرحبا");
  assert.equal(r.status, "too-short");
  assert.equal(r.top, null);
});

test("Egyptian sample is detected as Egyptian with evidence", () => {
  const r = detectDialect("إزيك عامل ايه؟ أنا عايز أروح دلوقتي علشان كده مش هقدر أستنى أوي");
  assert.equal(r.status, "ok");
  assert.equal(r.top, "egyptian");
  assert.ok(r.evidence.egyptian.length >= 3);
  assert.ok(r.confidence > 0.3);
  assert.equal(r.register, "informal");
});

test("Levantine sample is detected as Levantine", () => {
  const r = detectDialect("شو هاد؟ هلق بدي روح، كتير منيح هيك، رح شوفك بكرا");
  assert.equal(r.top, "levantine");
  assert.ok(r.evidence.levantine.includes("شو"));
});

test("Gulf sample is detected as Gulf", () => {
  const r = detectDialect("شلونك؟ شخبارك؟ وايد زين، أبغى أروح الحين، ترا الجو حيل حار");
  assert.equal(r.top, "gulf");
  assert.ok(r.evidence.gulf.length >= 3);
});

test("Maghrebi sample is detected as Maghrebi", () => {
  const r = detectDialect("واش راك؟ لاباس؟ بغيت نمشي دابا حيت عندي بزاف ديال الخدمة، مزيان؟");
  assert.equal(r.top, "maghrebi");
  assert.ok(r.evidence.maghrebi.length >= 3);
});

test("MSA news-style sample is detected as MSA and formal", () => {
  const r = detectDialect(
    "أعلنت الحكومة التي تتابع الملف أنه قد تم التوصل إلى اتفاق، حيث أكد المسؤولون أن ذلك سوف يسهم بالتالي في تحسين الوضع"
  );
  assert.equal(r.top, "msa");
  assert.equal(r.register, "formal");
});

test("shares sum to approximately 1 when evidence exists", () => {
  const r = detectDialect("إزيك عامل ايه دلوقتي؟ عايز تروح فين كده؟");
  const sum = Object.values(r.shares).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 0.01, `shares sum ${sum}`);
});

test("code-switching with English is detected", () => {
  const r = detectDialect("شو رأيك نعمل meeting بكره مع the team ونبعت email؟ هيك أحسن");
  assert.equal(r.codeSwitching.detected, true);
  assert.ok(r.codeSwitching.latinRatio > 0);
  assert.ok(r.codeSwitching.englishTokens.includes("meeting"));
});

test("pure Arabic text does not flag code-switching", () => {
  const r = detectDialect("شو هاد الحكي؟ هلق بدي أعرف ليش هيك صار معنا");
  assert.equal(r.codeSwitching.detected, false);
  assert.equal(r.codeSwitching.latinRatio, 0);
});

test("normalisation folds hamza, teh marbuta and diacritics", () => {
  assert.equal(normalizeArabic("إزيّك"), "ازيك");
  assert.equal(normalizeArabic("مدرسة"), "مدرسه");
  assert.deepEqual(tokenize("شو، هيك!"), ["شو", "هيك"]);
});

test("repeated single marker does not give full confidence", () => {
  const r = detectDialect("كده كده كده كده كده كده");
  assert.ok(r.confidence < 0.9, `confidence ${r.confidence}`);
});

test("mixed formal/informal cues yield mixed register", () => {
  const r = detectDialect("الذي قال هيك شو؟ التي أكدت أنه قد صار كده دلوقتي");
  assert.equal(r.register, "mixed");
});

/* ---- Regression tests: critic round 2 ---- */

test("MSA function words do not outvote a distinctive Egyptian marker", () => {
  const r = detectDialect(
    "أنا عايز أروح الشغل في الصبح من البيت على المكتب مع صاحبي بعد الفطار قبل الضهر عن طريق المترو"
  );
  assert.equal(r.top, "egyptian");
  assert.ok(r.scores.msa < r.scores.egyptian, JSON.stringify(r.scores));
});

test("function words alone never make MSA win (distinctive marker required)", () => {
  const r = detectDialect("في من على مع بعد قبل عن البيت الشغل");
  assert.equal(r.top, null);
  assert.match(r.message, /function words/);
});

test("leading clitics are stripped: وعايز وكده ودلوقتي وعلشان", () => {
  const r = detectDialect("وعايز اروح وكده ودلوقتي وعلشان الشغل");
  assert.equal(r.top, "egyptian");
  for (const marker of ["عايز", "كده", "دلوقتي", "علشان"]) {
    assert.ok(r.evidence.egyptian.includes(marker), marker);
  }
});

test("exact match wins over clitic stripping (بدي is not ب + دي)", () => {
  const r = detectDialect("بدي روح هلق شو هيك");
  assert.equal(r.top, "levantine");
  assert.ok(!r.evidence.egyptian.includes("دي"));
});

test("exact tie is ambiguous and lists the tied dialects", () => {
  const r = detectDialect("شو كده");
  assert.equal(r.status, "ambiguous");
  assert.equal(r.top, null);
  assert.deepEqual([...r.tied].sort(), ["egyptian", "levantine"]);
  assert.match(r.message, /Ambiguous/);
});

test("one marker repeated 50x stays low-confidence (unique-marker factor)", () => {
  const r = detectDialect("كده ".repeat(50));
  assert.equal(r.top, "egyptian");
  assert.ok(r.confidence < 0.5, `confidence ${r.confidence}`);
});

test("Arabic-Indic digits are not Arabic tokens", () => {
  const r = detectDialect("٢٥٠ ١٢٠٠");
  assert.equal(r.status, "too-short");
  assert.equal(r.arabicTokenCount, 0);
  const mixed = detectDialect("كده ٢٥٠ دلوقتي");
  assert.equal(mixed.arabicTokenCount, 2);
  assert.deepEqual(tokenize("كده٢٥٠"), ["كده", "٢٥٠"]);
});

test("Latin-majority / Arabizi input gets a script explanation", () => {
  const r = detectDialect("3ayez aroo7 el shoghl delwa2ty 3ashan keda");
  assert.equal(r.status, "too-short");
  assert.match(r.message, /Arabizi/);
});

test("بدي counts as an informal register cue", () => {
  const r = detectDialect("بدي روح بكرا على الشغل");
  assert.equal(r.register, "informal");
});

/* ---- Regression tests: critic round 3 (clitic over-strip) ---- */

test("والدي (my father) does not fire Egyptian دي", () => {
  const r = detectDialect("والدي راح الشغل اليوم بدري");
  assert.ok(!r.evidence.egyptian.includes("دي"), JSON.stringify(r.evidence));
  assert.notEqual(r.top, "egyptian");
});

test("والله / فالله do not fire Gulf (الله is pan-Arab, not a marker)", () => {
  for (const text of ["والله هذا كلام كبير اليوم", "فالله خير حافظ وهو أرحم الراحمين"]) {
    const r = detectDialect(text);
    assert.deepEqual(r.evidence.gulf, [], text);
    assert.notEqual(r.top, "gulf", text);
  }
});

test("وراه (behind him) does not fire Maghrebi راه", () => {
  const r = detectDialect("وراه الباب مفتوح على الشارع");
  assert.ok(!r.evidence.maghrebi.includes("راه"), JSON.stringify(r.evidence));
  assert.notEqual(r.top, "maghrebi");
});

test("وراني (behind me) does not fire Maghrebi راني", () => {
  const r = detectDialect("وراني تعبان اليوم من الشغل");
  assert.ok(!r.evidence.maghrebi.includes("راني"), JSON.stringify(r.evidence));
  assert.notEqual(r.top, "maghrebi");
});

test("وعم (and uncle) does not fire Levantine عم", () => {
  const r = detectDialect("وعم أحمد وصل البيت اليوم");
  assert.ok(!r.evidence.levantine.includes("عم"), JSON.stringify(r.evidence));
  assert.notEqual(r.top, "levantine");
});

test("وابي (and my father) does not fire Gulf ابي", () => {
  const r = detectDialect("وابي راح السوق اليوم بدري");
  assert.ok(!r.evidence.gulf.includes("ابي"), JSON.stringify(r.evidence));
});

test("genuine clitic stripping still works after the guards", () => {
  const r = detectDialect("وعايز اروح وكده ودلوقتي وعلشان الشغل");
  assert.equal(r.top, "egyptian");
  const lev = detectDialect("وشو هاد؟ وهلق بدي روح هيك");
  assert.ok(lev.evidence.levantine.includes("شو"));
  assert.ok(lev.evidence.levantine.includes("هلق"));
});

test("evidenceDetails show the surface token as written", () => {
  const r = detectDialect("وعايز اروح وكده دلوقتي");
  const details = r.evidenceDetails.egyptian;
  assert.ok(details.some((d) => d.surface === "وعايز" && d.marker === "عايز"));
  assert.ok(details.some((d) => d.surface === "وكده" && d.marker === "كده"));
  assert.ok(details.some((d) => d.surface === "دلوقتي" && d.marker === "دلوقتي"));
});
