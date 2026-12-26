import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateOutput, extractNumbers, extractEntities, stemToken } from "../src/evaluator.js";

const SOURCE =
  "أعلنت شركة النور أن أرباحها بلغت 250 مليون دولار في عام 2024، " +
  "وأن عدد الموظفين وصل إلى 1200 موظف في مقرها الرئيسي.";

test("faithful output scores high with no unsupported numbers", () => {
  const r = evaluateOutput(SOURCE, "بلغت أرباح شركة النور 250 مليون دولار في 2024، وعدد الموظفين 1200 موظف.");
  assert.equal(r.status, "ok");
  assert.deepEqual(r.unsupportedNumbers, []);
  assert.ok(r.score >= 75, `score ${r.score}`);
});

test("invented number is flagged and penalised", () => {
  const r = evaluateOutput(SOURCE, "بلغت أرباح شركة النور 900 مليون دولار في 2024.");
  assert.ok(r.unsupportedNumbers.includes("900"));
  assert.ok(r.breakdown.numbers < 0);
  assert.ok(r.score < 90);
});

test("Arabic-Indic digits in output match Western digits in source", () => {
  const r = evaluateOutput(SOURCE, "الأرباح ٢٥٠ مليون دولار والموظفون ١٢٠٠ موظف في ٢٠٢٤.");
  assert.deepEqual(r.unsupportedNumbers, []);
});

test("unsupported Latin named entity is flagged", () => {
  const r = evaluateOutput(
    "The company reported revenue growth this year and hired more staff.",
    "The company partnered with Microsoft Azure and reported revenue growth."
  );
  assert.ok(r.unsupportedEntities.some((e) => e.includes("Microsoft")));
  assert.ok(r.breakdown.entities < 0);
});

test("quoted entity absent from source is flagged", () => {
  const r = evaluateOutput(SOURCE, "قال التقرير إن مشروع «المدينة الذكية» حقق أرباحا كبيرة.");
  assert.ok(r.unsupportedEntities.some((e) => e.includes("المدينة الذكية")));
});

test("empty source and empty output are handled", () => {
  assert.equal(evaluateOutput("", "شيء ما").status, "empty-source");
  assert.equal(evaluateOutput(SOURCE, "  ").status, "empty-output");
  assert.equal(evaluateOutput(null, null).score, 0);
});

test("output dropping all key terms loses coverage points", () => {
  const r = evaluateOutput(SOURCE, "هذا نص قصير عام لا علاقة له بالموضوع إطلاقا اليوم.");
  assert.ok(r.missingKeyTerms.length > 0);
  assert.ok(r.breakdown.coverage < 0);
});

test("length ratio is reported and >1 when output is longer", () => {
  const r = evaluateOutput("نص قصير جدا هنا.", SOURCE + " " + SOURCE);
  assert.ok(r.lengthRatio > 1);
});

test("extractNumbers normalises separators, percent keeps its identity", () => {
  assert.deepEqual(extractNumbers("بلغت 1,250 و 45% و ٣٠٠"), ["1250", "45%", "300"]);
});

test("extractEntities finds capitalised sequences and acronyms", () => {
  const found = extractEntities("The team at New York used the API daily.");
  assert.ok(found.includes("New York"));
  assert.ok(found.includes("API"));
});

test("score is always within 0..100", () => {
  const r = evaluateOutput("أ ب ج.", "999 888 777 Microsoft Google Amazon «مشروع سري» كلام طويل جدا ".repeat(5));
  assert.ok(r.score >= 0 && r.score <= 100);
  assert.ok(["strong", "acceptable", "risky", "poor"].includes(r.grade));
});

/* ---- Regression tests: critic round 2 ---- */

const APP_SOURCE =
  "أعلنت شركة النور للتقنية أن أرباحها الصافية بلغت 250 مليون دولار خلال عام 2024، " +
  "بزيادة قدرها 18 بالمئة مقارنة بالعام السابق. وقال الرئيس التنفيذي إن عدد الموظفين " +
  "وصل إلى 1200 موظف، وإن الشركة تخطط لافتتاح مكتبين جديدين في المنطقة خلال عام 2025.";
const APP_FAITHFUL =
  "بلغت أرباح شركة النور للتقنية 250 مليون دولار في 2024 بزيادة 18 بالمئة، ووصل عدد الموظفين إلى 1200 موظف، مع خطط لافتتاح مكتبين جديدين في 2025.";

test("entity support is token-set membership, not substring (AI vs said)", () => {
  const r = evaluateOutput("He said the plan worked.", "AI improved the plan.");
  assert.ok(r.unsupportedEntities.includes("AI"));
});

test("entity support is token-set membership, not substring (data vs database)", () => {
  const r = evaluateOutput("The database is large.", "Data shows growth.");
  assert.ok(r.unsupportedEntities.includes("Data"));
});

test("entity support is token-set membership, not substring (York vs Yorkshire)", () => {
  const r = evaluateOutput("Yorkshire is a county.", "York is a city.");
  assert.ok(r.unsupportedEntities.includes("York"));
});

test("ال-stripping: entity supported when source has the definite form", () => {
  const r = evaluateOutput(
    "زار الوفد المدينة الذكية أمس وتفقد المشاريع.",
    "قال التقرير إن مشروع «المدينة الذكية» تقدم."
  );
  assert.ok(!r.unsupportedEntities.some((e) => e.includes("المدينة الذكية")));
});

test("curly-quote entities are extracted (‘…’ and “…”)", () => {
  assert.ok(extractEntities("مشروع ‘المدينة الذكية’ جديد").some((e) => e.includes("المدينة")));
  assert.ok(extractEntities("مشروع “المدينة الذكية” جديد").some((e) => e.includes("المدينة")));
});

test("faithful app sample scores strong (>=85)", () => {
  const r = evaluateOutput(APP_SOURCE, APP_FAITHFUL);
  assert.ok(r.score >= 85, `score ${r.score} missing ${r.missingKeyTerms}`);
  assert.equal(r.grade, "strong");
});

test("key terms exclude خلال/عام and fold possessives (أرباحها ≈ أرباح)", () => {
  const r = evaluateOutput(APP_SOURCE, APP_FAITHFUL);
  assert.ok(!r.missingKeyTerms.includes("خلال"));
  assert.ok(!r.missingKeyTerms.includes("عام"));
  assert.ok(r.coveredKeyTerms.includes("ارباح"));
  assert.ok(r.coveredKeyTerms.includes("موظف")); // الموظفين ≈ موظف
});

test("numbers: 250.0 = 250 and Arabic decimal separator U+066B", () => {
  assert.deepEqual(extractNumbers("250.0"), ["250"]);
  assert.deepEqual(extractNumbers("٢٥٠٫٥"), ["250.5"]);
  const r = evaluateOutput("بلغت الأرباح 250 مليون.", "بلغت الأرباح 250.0 مليون.");
  assert.deepEqual(r.unsupportedNumbers, []);
});

test("numbers: sign and percent are identity, بالمئة equals %", () => {
  assert.deepEqual(extractNumbers("-5 و 45% و 18 بالمئة"), ["-5", "45%", "18%"]);
  const sign = evaluateOutput("النمو 5 بالمئة.", "النمو -5 بالمئة.");
  assert.ok(sign.unsupportedNumbers.includes("-5%"));
  const pct = evaluateOutput("النمو 45.", "النمو 45%.");
  assert.ok(pct.unsupportedNumbers.includes("45%"));
  const word = evaluateOutput("النمو 18%.", "النمو 18 بالمئة.");
  assert.deepEqual(word.unsupportedNumbers, []);
});

test("numbers: 1.250 is a decimal, 1.250.000 is thousands-grouped", () => {
  assert.deepEqual(extractNumbers("1.250"), ["1.25"]);
  assert.deepEqual(extractNumbers("1.250.000"), ["1250000"]);
  assert.deepEqual(extractNumbers("2024-2025"), ["2024", "2025"]); // range, not sign
});

test("length ratio >2 caps score and grade at risky", () => {
  const r = evaluateOutput(SOURCE, `${SOURCE} ${SOURCE} ${SOURCE}`);
  assert.ok(r.lengthRatio > 2);
  assert.ok(r.score <= 64, `score ${r.score}`);
  assert.ok(["risky", "poor"].includes(r.grade));
});

test("negation added in output is flagged and penalised", () => {
  const r = evaluateOutput("The drug is effective.", "The drug is not effective.");
  assert.deepEqual(r.negationMismatch.added, ["not"]);
  assert.ok(r.breakdown.negation < 0);
});

test("negation dropped from source is flagged (Arabic)", () => {
  const r = evaluateOutput("الدواء ليس فعالا في هذه الحالة.", "الدواء فعال في هذه الحالة.");
  assert.ok(r.negationMismatch.dropped.includes("ليس"));
  assert.ok(r.breakdown.negation < 0);
});

/* ---- Regression tests: critic round 3 ---- */

test("negation is presence-based: لا→لم rephrasing does not flag", () => {
  const r = evaluateOutput("لا يوجد دليل على ذلك.", "لم يوجد دليل على ذلك.");
  assert.deepEqual(r.negationMismatch, { added: [], dropped: [] });
  assert.equal(r.breakdown.negation, 0);
});

test("negation is presence-based: بدون→دون does not flag", () => {
  const r = evaluateOutput("جاء الرجل بدون موعد مسبق.", "جاء الرجل دون موعد مسبق.");
  assert.deepEqual(r.negationMismatch, { added: [], dropped: [] });
});

test("negation is presence-based: ليس→لا توجد does not flag", () => {
  const r = evaluateOutput("ليس هناك دليل قاطع.", "لا توجد أدلة قاطعة.");
  assert.deepEqual(r.negationMismatch, { added: [], dropped: [] });
});

test("negation is presence-based: does not→never and cannot→can't do not flag", () => {
  const a = evaluateOutput("The drug does not work.", "The drug never works.");
  assert.deepEqual(a.negationMismatch, { added: [], dropped: [] });
  const b = evaluateOutput("It cannot be done today.", "It can't be done today.");
  assert.deepEqual(b.negationMismatch, { added: [], dropped: [] });
});

test("غير قانوني → قانوني flags dropped negation", () => {
  const r = evaluateOutput("هذا الإجراء غير قانوني تماما.", "هذا الإجراء قانوني تماما.");
  assert.ok(r.negationMismatch.dropped.includes("غير"));
  assert.ok(r.breakdown.negation < 0);
});

test("ما نجح → نجح flags dropped negation (verb-negating ما)", () => {
  const r = evaluateOutput("ما نجح المشروع في تحقيق هدفه.", "نجح المشروع في تحقيق هدفه.");
  assert.ok(r.negationMismatch.dropped.includes("ما"));
  assert.ok(r.breakdown.negation < 0);
});

test("عدم وجود → وجود flags dropped negation", () => {
  const r = evaluateOutput("أكد التقرير عدم وجود دليل.", "أكد التقرير وجود دليل.");
  assert.ok(r.negationMismatch.dropped.includes("عدم"));
  assert.ok(r.breakdown.negation < 0);
});

test("relative/interrogative ما is not negation (ما هو…؟)", () => {
  const r = evaluateOutput("ما هو سبب التأخير؟", "سبب التأخير واضح.");
  assert.deepEqual(r.negationMismatch, { added: [], dropped: [] });
});

test("numbers: .5% extracts as 0.5%, so a 10x change is flagged", () => {
  assert.deepEqual(extractNumbers("النمو .5% فقط"), ["0.5%"]);
  const r = evaluateOutput("بلغ النمو .5% هذا العام.", "بلغ النمو 5% هذا العام.");
  assert.ok(r.unsupportedNumbers.includes("5%"));
  const faithful = evaluateOutput("بلغ النمو 0.5% هذا العام.", "بلغ النمو .5% هذا العام.");
  assert.deepEqual(faithful.unsupportedNumbers, []);
});

test("numbers: 50 بالمائة and 50 في المئة both equal 50%", () => {
  assert.deepEqual(extractNumbers("50 بالمائة"), ["50%"]);
  assert.deepEqual(extractNumbers("50 في المئة"), ["50%"]);
  const r = evaluateOutput("النسبة 50% من المشاركين.", "النسبة 50 بالمائة من المشاركين.");
  assert.deepEqual(r.unsupportedNumbers, []);
  const r2 = evaluateOutput("النسبة 50 في المئة من المشاركين.", "النسبة 50% من المشاركين.");
  assert.deepEqual(r2.unsupportedNumbers, []);
});

test("numbers: decimal comma 1,5 = 1.5 and 12,5% = 12.5%", () => {
  assert.deepEqual(extractNumbers("القيمة 1,5 مليون"), ["1.5"]);
  assert.deepEqual(extractNumbers("النسبة 12,5% اليوم"), ["12.5%"]);
  // Thousands grouping with three digits is unchanged.
  assert.deepEqual(extractNumbers("بلغت 1,250 وحدة"), ["1250"]);
  const r = evaluateOutput("النمو 12.5% هذا العام.", "النمو 12,5% هذا العام.");
  assert.deepEqual(r.unsupportedNumbers, []);
});

test("stemmer guard: وزير/وردة/الوالي/news do not collide", () => {
  assert.equal(stemToken("وزير"), "وزير");
  assert.equal(stemToken("الوزير"), "وزير");
  assert.notEqual(stemToken("وزير"), stemToken("زير"));
  assert.equal(stemToken("وردة"), "ورده");
  assert.notEqual(stemToken("وردة"), stemToken("ردة"));
  assert.equal(stemToken("الوالي"), "والي");
  assert.notEqual(stemToken("الوالي"), stemToken("الي"));
  assert.equal(stemToken("news"), "news");
  assert.notEqual(stemToken("news"), stemToken("new"));
});

test("punctuation-only source/output count as empty", () => {
  assert.equal(evaluateOutput("!!! ؟؟؟ ...", "نص حقيقي هنا اليوم.").status, "empty-source");
  assert.equal(evaluateOutput("نص حقيقي هنا اليوم.", "!!! ؟؟؟").status, "empty-output");
});

test("غير ذلك (other than that) is not negation", () => {
  const r = evaluateOutput("ذكر التقرير غير ذلك من الأمور.", "ذكر التقرير أمورا أخرى.");
  assert.deepEqual(r.negationMismatch, { added: [], dropped: [] });
});
