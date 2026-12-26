import { detectDialect, DIALECTS } from "./dialect.js";
import { evaluateOutput } from "./evaluator.js";

const $ = (id) => document.getElementById(id);

const SAMPLES = {
  levantine: "شو هاد الحكي؟ هلق بدي روح عالشغل، كتير منيح هيك، رح شوفك بكرا إذا الله راد، يسلمو إيديك",
  egyptian: "إزيك عامل ايه؟ أنا عايز أروح دلوقتي علشان كده مش هقدر أستنى أوي، ده كلام جامد خالص",
  gulf: "شلونك؟ شخبارك؟ وايد زين الحمد لله، أبغى أروح الحين، ترا الجو حيل حار اليوم، يعطيك العافية",
  maghrebi: "واش راك؟ لاباس؟ بغيت نمشي دابا حيت عندي بزاف ديال الخدمة، واش مزيان هكا ولا خاصني نبدل؟",
  msa: "أعلنت الحكومة التي تتابع الملف أنه قد تم التوصل إلى اتفاق شامل، حيث أكد المسؤولون أن ذلك سوف يسهم بالتالي في تحسين الوضع الاقتصادي خلال الفترة المقبلة",
  mixed: "شو رأيك نعمل meeting بكرا مع the team ونبعت email للكل؟ هيك أحسن، okay thanks",
};

const EVAL_SOURCE =
  "أعلنت شركة النور للتقنية أن أرباحها الصافية بلغت 250 مليون دولار خلال عام 2024، " +
  "بزيادة قدرها 18 بالمئة مقارنة بالعام السابق. وقال الرئيس التنفيذي إن عدد الموظفين " +
  "وصل إلى 1200 موظف، وإن الشركة تخطط لافتتاح مكتبين جديدين في المنطقة خلال عام 2025.";
const EVAL_SAMPLES = {
  faithful:
    "بلغت أرباح شركة النور للتقنية 250 مليون دولار في 2024 بزيادة 18 بالمئة، ووصل عدد الموظفين إلى 1200 موظف، مع خطط لافتتاح مكتبين جديدين في 2025.",
  hallucinated:
    "حققت شركة النور أرباحا قياسية بلغت 900 مليون دولار في 2024 بعد شراكتها مع Microsoft، " +
    "ووصل عدد موظفيها إلى 5000 موظف، وأعلنت مشروع «المدينة الذكية» بقيمة مليار دولار.",
};

function chip(text, cls = "") {
  const span = document.createElement("span");
  span.className = `chip ${cls}`.trim();
  span.textContent = text;
  span.dir = "auto";
  if (/[\u0621-\u064A]/.test(text)) span.lang = "ar";
  return span;
}

function renderChips(container, items, emptyText, cls = "") {
  container.replaceChildren();
  if (!items.length) {
    container.append(chip(emptyText, "none"));
    return;
  }
  for (const item of items) container.append(chip(item, cls));
}

/* ---------------- Dialect detector ---------------- */

function runDetection() {
  const result = detectDialect($("dialect-input").value);
  const box = $("dialect-result");
  $("dialect-status").textContent = result.message;

  if (result.status !== "ok" && result.status !== "ambiguous") {
    box.hidden = true;
    return;
  }
  box.hidden = false;

  const topInfo = DIALECTS.find((d) => d.id === result.top);
  if (result.status === "ambiguous") {
    const tiedLabels = result.tied
      .map((id) => DIALECTS.find((d) => d.id === id)?.label ?? id)
      .join(" / ");
    $("dialect-verdict").textContent = `Ambiguous — tied: ${tiedLabels}`;
  } else {
    $("dialect-verdict").textContent = topInfo
      ? `Most likely: ${topInfo.label} (${topInfo.labelAr})`
      : "No clear dialect signal in this text.";
  }

  const bars = $("dialect-bars");
  bars.replaceChildren();
  const ranked = [...DIALECTS].sort((a, b) => result.shares[b.id] - result.shares[a.id]);
  for (const d of ranked) {
    const row = document.createElement("div");
    row.className = `bar-row${d.id === result.top ? " winner" : ""}`;

    const label = document.createElement("span");
    label.className = "bar-label";
    label.textContent = `${d.label} `;
    const ar = document.createElement("span");
    ar.className = "ar";
    ar.textContent = d.labelAr;
    ar.lang = "ar";
    label.append(ar);

    const track = document.createElement("div");
    track.className = "bar-track";
    track.setAttribute("role", "img");
    track.setAttribute("aria-label", `${d.label}: ${Math.round(result.shares[d.id] * 100)} percent of dialect evidence`);
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.round(result.shares[d.id] * 100)}%`;
    track.append(fill);

    const value = document.createElement("span");
    value.className = "bar-value";
    value.textContent = `${Math.round(result.shares[d.id] * 100)}%`;

    row.append(label, track, value);
    bars.append(row);
  }

  $("fact-register").textContent = result.register;
  $("fact-confidence").textContent = `${Math.round(result.confidence * 100)}%`;
  $("fact-tokens").textContent = String(result.arabicTokenCount);
  $("fact-code").textContent = result.codeSwitching.detected
    ? `Yes — ${Math.round(result.codeSwitching.latinRatio * 100)}% Latin script (${result.codeSwitching.englishTokens.join(", ") || "Latin tokens"})`
    : "Not detected";

  const evidence = $("evidence");
  evidence.replaceChildren();
  let anyEvidence = false;
  for (const d of ranked) {
    if (!result.evidence[d.id].length) continue;
    anyEvidence = true;
    const group = document.createElement("div");
    group.className = "evidence-group";
    const gl = document.createElement("span");
    gl.className = "group-label";
    gl.textContent = d.label;
    group.append(gl);
    // Chips show the surface token as written (وعايز); when a clitic was
    // stripped, the matched marker follows it (وعايز ← عايز).
    for (const { surface, marker } of result.evidenceDetails[d.id]) {
      group.append(chip(surface === marker ? surface : `${surface} ← ${marker}`));
    }
    evidence.append(group);
  }
  if (!anyEvidence) evidence.append(chip("No markers found", "none"));
}

document.querySelectorAll("[data-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("dialect-input").value = SAMPLES[btn.dataset.sample] ?? "";
    runDetection();
  });
});
$("detect-btn").addEventListener("click", runDetection);
$("clear-dialect-btn").addEventListener("click", () => {
  $("dialect-input").value = "";
  $("dialect-result").hidden = true;
  $("dialect-status").textContent = "";
  $("dialect-input").focus();
});

/* ---------------- LLM output evaluator ---------------- */

function runEvaluation() {
  const result = evaluateOutput($("source-input").value, $("output-input").value);
  const box = $("eval-result");
  if (result.status !== "ok") {
    box.hidden = true;
    $("eval-status").textContent = result.notes[0] ?? "";
    return;
  }
  $("eval-status").textContent = "";
  box.hidden = false;

  const badge = $("eval-score");
  badge.textContent = String(result.score);
  badge.className = `score-badge${result.score < 65 ? " risky" : ""}`;
  badge.setAttribute("aria-label", `Faithfulness score ${result.score} out of 100, grade ${result.grade}`);
  $("eval-grade").textContent =
    `Grade: ${result.grade} — heuristic faithfulness score ${result.score}/100`;

  const notes = $("eval-notes");
  notes.replaceChildren();
  for (const note of result.notes) {
    const li = document.createElement("li");
    li.textContent = note;
    notes.append(li);
  }

  renderChips($("unsupported-numbers"), result.unsupportedNumbers, "None — all numbers supported", "warn");
  renderChips($("unsupported-entities"), result.unsupportedEntities, "None — all entities supported", "warn");
  renderChips($("missing-terms"), result.missingKeyTerms, "None — key terms covered");

  const labels = {
    numbers: "Unsupported numbers",
    entities: "Unsupported entities",
    coverage: "Missing key-term coverage",
    length: "Length ratio",
    negation: "Negation flip",
  };
  const tbody = $("breakdown-body");
  tbody.replaceChildren();
  for (const [key, label] of Object.entries(labels)) {
    const tr = document.createElement("tr");
    const tdLabel = document.createElement("td");
    tdLabel.textContent = label;
    const tdValue = document.createElement("td");
    tdValue.textContent = result.breakdown[key] === 0 ? "0" : String(result.breakdown[key]);
    tr.append(tdLabel, tdValue);
    tbody.append(tr);
  }
  $("length-ratio").textContent =
    `Output/source length ratio: ${result.lengthRatio} (covered key terms: ${result.coveredKeyTerms.length})`;
}

document.querySelectorAll("[data-eval-sample]").forEach((btn) => {
  btn.addEventListener("click", () => {
    $("source-input").value = EVAL_SOURCE;
    $("output-input").value = EVAL_SAMPLES[btn.dataset.evalSample] ?? "";
    runEvaluation();
  });
});
$("evaluate-btn").addEventListener("click", runEvaluation);

// Sensible first paint: show the Egyptian sample + faithful evaluation.
$("dialect-input").value = SAMPLES.egyptian;
runDetection();
$("source-input").value = EVAL_SOURCE;
$("output-input").value = EVAL_SAMPLES.hallucinated;
runEvaluation();
