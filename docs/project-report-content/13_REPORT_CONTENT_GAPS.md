# 13 — Report Content Gaps, Required Data Register & Page Budget Estimate

> **Verification & Honesty Statement:** All technical details authored inside `docs/project-report-content/` match inspected files, migrations, schemas, model registries, evaluation JSONs/CSVs, and test ledgers inside the repository. Any administrative metadata, unexecuted verification evidence, or live UI screenshot missing from source control is listed explicitly below as **`REQUIRED DATA`** or an unresolved engineering item. **Final 75–85 page compliance is an estimated layout projection and is NOT claimed verified until formatted inside the final Microsoft Word (`.docx`) template.**

---

## 1. Explicit `REQUIRED DATA` & Placeholder Register

| Item Category | Placeholder / Missing Evidence | Where Located | Action Required Before Final Submission |
|---|---|---|---|
| **Institutional & Student Metadata** | Student Names (`4` slots), USNs (`4` slots), Department Name (`CSE`/`AI&ML`), Guide Name/Designation, HOD Name, Principal Name, Examiner Names, Academic Year, Dates, Emblem/Logo | `01_ABSTRACT.md` (Cover, Certificate, Declaration, Acknowledgement) | Fill directly from college Phase-II approval records without guessing |
| **Working Application UI Screenshots** | Live screenshots for Farmer Dashboard, Leaflet Parcel Map + Soil Card, Disease Grad-CAM Upload, and Bilingual Chatbot (`Figures 5.3–5.6`) | `06_CHAPTER_5_RESULTS_DISCUSSION.md` (Sec. 5.13), `11_FIGURE_INVENTORY.md` | Boot `frontend` + `backend` + `ai-service`, log in (`demo.farmer@agrisense.test`), and capture crisp PNG screenshots |
| **Plagiarism & AI Report** | Drillbit Similarity %, AI-Generation %, Receipt ID, Guide Sign-Off | `10_APPENDICES_CONTENT.md` (Appendix II) | Submit consolidated `.docx` to college Drillbit portal and attach official summary sheet |
| **Research Paper / Patent Proof** | Manuscript title, acceptance certificate, DOI/Application No., scanned proof | `10_APPENDICES_CONTENT.md` (Appendix III) | Attach conference/journal acceptance or mark `[Not Applicable]` if absent |
| **High-Resolution Vector Diagrams** | Rendered PNG/SVG images of Mermaid flowcharts/ER/DFD specs (`Figures 3.1–3.9`, `4.1–4.5`) | `04_CHAPTER_3_METHODOLOGY.md`, `05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md`, `docs/final-project/` | Render Mermaid definitions via `mmdc` / Mermaid Live into crisp 300-DPI PNGs for Word insertion |

---

## 2. Technical / Verification Gaps Confirmed in Repository

| Technical Gap | Current Ground-Truth Status | Recommended Disclosure Policy in Viva / Defense |
|---|---|---|
| **WhatsApp & SMS Notification Delivery** | **`BLOCKED`** — Consent, preferences, retry queues, and unit tests work; Meta Cloud API templates, Twilio credentials, and Indian DLT headers are unconfigured. | Present state machine, consent ledger, and queue tests cleanly; explicitly state zero external farmer messages were sent. |
| **Disease Model Runtime Gate & OOD Field Dataset** | `plant_disease_efficientnetb4.h5` is `CANDIDATE` (fails closed `503` unless `AGRISENSE_ALLOW_CANDIDATE_DISEASE_MODEL=true`); `ood_evaluation.status = "not_evaluated"`. | Highlight grouped deduplicated Dataset1 test accuracy (`95.27%` / `98.07%`) and honest fail-closed governance as a strength, not a hidden flaw. |
| **Runtime Price Forecasting Gate & Volatile Crops** | Stage 5 generated 60 models and revalidation proved linear `Ridge` beats GBDTs on short volatile horizons (`MAE = 71.77`), while 2026 Onion/Wheat holdouts yield negative $R^2$. Runtime `/forecast` returns `503` until `APPROVED`. | Emphasize forensic audit rejecting prior fake $R^2=0.9999$ and explain baseline-beating gating criteria. |
| **Backend Jest Pre-Existing Drift** | `61 passed, 4 skipped, 2 failed` documented in `docs/A10_INTEGRATION_COMPLETION_REPORT.md` (`phase8-chatbot-rag.spec.ts:346` & `migration-runner.spec.ts:16` expecting 27 vs. 28 migrations). | Report exact pass/skip/fail ledger transparently in Table 5.5 without claiming "all Jest tests pass". |
| **Containerization & Satellite NDVI** | Zero Dockerfiles / `docker-compose.yml` exist; `vegetation/` module holds stubs without live Google Earth Engine telemetry. | Clearly classify Docker and Sentinel-2 GEE pipelines under Future Scope (Section 6.4). |

---

## 3. Estimated Phase-II Word Report Page-Allocation Budget (Target: 80–85 Pages)

> **Layout Assumptions (Standard VTU / CIT Engineering Format):** A4 paper, Times New Roman `12 pt` body (`1.5` line spacing), `14–16 pt` bold headings, bordered academic tables, cleanly spaced 300-DPI diagrams (~0.5–0.8 pages per complex diagram/ER/screenshot). **Note:** Exact page count must be verified only after assembling text, diagrams, and screenshots into Microsoft Word.

| Report Section / Source File | Estimated Formatted Page Span | Estimated Page Count |
|---|---|---|
| **Preliminary Pages** (`01_ABSTRACT.md`: Cover, Certificate, Declaration, Ack, Abstract, TOC, LOF, LOT, Abbreviations) | Roman `i–xi` *(before Page 1)* | ~10–11 *(prelim)* |
| **Chapter I — Introduction** (`02_CHAPTER_1_INTRODUCTION.md`) | Main Pages 1–8 | ~7–8 pages |
| **Chapter II — Literature Survey** (`03_CHAPTER_2_LITERATURE_SURVEY.md` incl. 28-study Table 2.1 + gap synthesis) | Main Pages 9–20 | ~11–12 pages |
| **Chapter III — Methodology / Flowchart** (`04_CHAPTER_3_METHODOLOGY.md` incl. 14 sections + 9 rendered Flowcharts/Sequences) | Main Pages 21–35 | ~13–15 pages |
| **Chapter IV — System Design & Implementation** (`05_CHAPTER_4_SYSTEM_DESIGN_IMPLEMENTATION.md` incl. Tables 4.1–4.10 + Block/ER/DFD/State diagrams) | Main Pages 36–62 | ~24–27 pages |
| **Chapter V — Working Model / Results & Discussion** (`06_CHAPTER_5_RESULTS_DISCUSSION.md` incl. Tables 5.1–5.6 + Eval plots & 4 UI Screenshots) | Main Pages 63–74 | ~11–13 pages |
| **Chapter VI — Conclusion & Future Scope** (`07_CHAPTER_6_CONCLUSION_FUTURE_SCOPE.md`) | Main Pages 75–78 | ~4–5 pages |
| **References (`08_IEEE_REFERENCES.md`, 43 entries) & SDG Mapping (`09_SDG_MAPPING.md`)** | Main Pages 79–83 | ~4–5 pages |
| **Appendices I, II, III** (`10_APPENDICES_CONTENT.md`) | Main Pages 84–88 | ~4–5 pages |
| **Projected Total (Main Technical Body + References/SDG/Appendices)** | — | **~78–90 pages** *(plus ~10–11 preliminary Roman pages)* |

At ~78–90 estimated main pages (excluding uncounted front matter or including ~88–100 total bound pages once Figures 3.1–5.6 are rendered into PNGs and Appendix II/III inserts are bound), the prepared content comfortably targets the **80–85 page** goal and clears the **75-page** academic threshold **subject to final Word DOCX verification**.
