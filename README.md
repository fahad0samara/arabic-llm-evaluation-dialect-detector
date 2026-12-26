# Arabic Dialect Detector & LLM Output Evaluator

Two transparent, explainable Arabic-NLP tools that run entirely in the
browser — **vanilla JavaScript, zero dependencies, no API calls, no build
step**.

> **Honest framing:** this is a *heuristic demo / baseline*, not a trained
> ML model. Every score can be traced to visible evidence (the exact
> marker words, numbers, or entities that fired). That traceability is the
> point: it shows how evaluation logic can be made auditable before — or
> alongside — heavier model-based judges.

**Fonts / network (honest trade-off):** the only network requests this page makes are to Google Fonts (`fonts.googleapis.com` stylesheet + `fonts.gstatic.com` woff2 for Inter / IBM Plex Sans Arabic / mono). That is allowed explicitly by the amended CSP in `index.html` (`style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com`); everything else is `default-src 'self'` — no API calls, no analytics, no CDN scripts. Self-hosting subset woff2 would remove even that request and is the preferred follow-up (design-system §3 option 1). If fonts fail to load, the system font stack is used.

## What it does

### 1. Dialect detector (`src/dialect.js`)
Classifies Arabic text as **Levantine, Egyptian, Gulf, Maghrebi, or Modern
Standard Arabic (MSA)** using weighted marker lexicons, and reports:

- per-dialect evidence share (bars) and the **evidence markers** found
- a tempered **confidence** (winner share × evidence volume × distinct
  markers — repeating one word, e.g. كده ×50, never yields high confidence)
- exact ties reported as **ambiguous** with the tied dialects listed;
  pan-Arab function words (في، من، على…) carry near-zero weight and MSA
  only wins with a distinctive MSA marker, so a colloquial sentence full
  of prepositions is not classified as MSA; leading clitics are stripped
  (وعايز → عايز) with over-strip guards — والدي (my father), وراه
  (behind him), وعم (and uncle), وابي and والله/فالله never fire
  دي/راه/عم/ابي/Gulf (الله is pan-Arab, not a Gulf marker) — and
  evidence chips show the surface token as written (وعايز ← عايز)
- **register**: formal / informal / mixed, from cue-word balance
- **code-switching**: Latin-script ratio and recognised English tokens
- graceful handling of empty / too-short input

Orthographic normalisation folds hamza/alef forms, teh marbuta, alef
maksura, diacritics and tatweel, so spelling variants match one lexicon
entry. Repeated markers count with diminishing returns (√count).

### 2. LLM output evaluator (`src/evaluator.js`)
Checks a model output (summary / answer / rewrite) against its source and
flags likely hallucinations:

- **unsupported numbers** — in the output but not the source
  (Arabic-Indic digits `٢٥٠` are normalised to `250`; `.5%` = `0.5%`,
  `50 بالمائة` = `50 في المئة` = `50%`, decimal comma `1,5` = `1.5`
  and `12,5%` = `12.5%`)
- **unsupported named entities** — capitalised Latin sequences, acronyms,
  and quoted strings absent from the source, checked by stemmed token-set
  membership (never substring: "AI" is not supported by "said")
- **missing key terms** — source content terms the output dropped
  (stemming folds ال- prefixes and possessives: أرباحها ≈ أرباح)
- **negation flips** — negation *presence* added or dropped vs the
  source (rephrasing لا→لم, بدون→دون, ليس→لا توجد, "does not"→"never"
  or "cannot"→"can't" is not a flip; غير قانوني→قانوني, ما نجح→نجح
  and عدم وجود→وجود are)
- **length ratio** — output more than 2× the source caps the grade
- a transparent **0–100 score** with itemised deductions and a grade

## Screenshot description

The page opens with a dark-green header, then two white cards. Card 1
shows sample buttons (Levantine · شامي, Egyptian · مصري, …), an RTL-aware
textarea pre-loaded with an Egyptian sample, five horizontal dialect bars
(Egyptian highlighted), fact tiles (register, confidence, tokens,
code-switching), and evidence-marker chips grouped by dialect. Card 2
shows source/output textareas side by side, a circular score badge,
plain-language notes, warning chips for unsupported numbers/entities, and
a deductions table. A final card documents methodology and limitations.

## Architecture

```
index.html          page structure, accessible labels, RTL-aware inputs
styles.css          responsive layout, focus states, reduced-motion support
src/dialect.js      pure dialect/register/code-switch logic (no DOM)
src/evaluator.js    pure faithfulness logic (no DOM), imports dialect.js
src/app.js          DOM wiring only — renders results from the pure modules
tests/              Node built-in test runner suites (69 tests)
.github/workflows/  CI (node --test) + GitHub Pages deploy
```

The logic modules are pure functions with no DOM access, which is what
makes them unit-testable in Node and reusable elsewhere (CLI, API, worker).

## Run it

Serve it statically (the page uses ES modules, which browsers refuse to
load from `file://` — opening `index.html` directly will not work):

```bash
npm start          # python3 -m http.server 8000, then visit localhost:8000
# or: npx serve .
```

## Test it

Requires Node ≥ 20. No install step (zero dependencies):

```bash
node --test        # or: npm test
```

69 tests cover dialect classification per variety, register and
code-switch detection, normalisation, empty/short input, clitic
over-strip guards, unsupported number/entity flagging, Arabic-Indic
digit / decimal-comma / percent-word matching, presence-based
negation, coverage, length ratio, and score bounds.

## Methodology & limitations

- **Lexical scoring** is a classic pre-neural baseline. It is fast,
  explainable and works offline, but it cannot use context the way a
  fine-tuned Arabic transformer (e.g. CAMeL-BERT / AraBERT-style models)
  can. Short, formal, or pan-Arab text is genuinely ambiguous, and
  neighbouring dialects share vocabulary.
- The evaluator catches **surface hallucinations** (new numbers/entities).
  A fluent falsehood that reuses source vocabulary will pass. In
  production, pair this cheap check with human review and/or an
  LLM-as-judge, and log disagreements between them.
- Entity extraction is regex-based: Arabic names without quotes can be
  missed; sentence-initial capitalisation can over-flag. Both failure
  modes are visible in the output rather than hidden inside a score.
- Entity support is stemmed token-set membership, not phrase matching:
  an entity whose tokens are *scattered* anywhere in the source (in any
  order, in unrelated sentences) counts as supported. Order, proximity
  and co-reference are not checked, so a recombined entity can pass.
- Dialect coverage is five varieties: **Iraqi, Sudanese, Yemeni and
  Libyan Arabic are not covered**, and Arabizi (Arabic in Latin letters)
  is not read.
- Number canonicalisation treats `1.250` as the decimal 1.25 (a single
  dot with three digits is ambiguous); `1.250.000` and `1,250` are read
  as thousands-grouped. Sign and percent are identity: `-5 ≠ 5`,
  `45% ≠ 45`, but `18 بالمئة = 18%`.

## Licence

MIT © Fahad Samara — see [LICENSE](LICENSE).
