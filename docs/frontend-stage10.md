# Frontend Stage 10: statistical results presentation

Frontend only. No backend or API change.

## Audit

The backend runs eight methods. Each returns `results`, `methodology`, `assumptions`, `limitations`, `visualizationData` and one interpretation paragraph. The shapes below are from completed analyses of the synthetic benchmark dataset (`tests/fixtures/benchmark-analyses.json`).

| Method | Sample size shape | Effect size | Chart |
| --- | --- | --- | --- |
| Descriptive statistics | `{ valid, excludedMissingOrInvalid }` | none | histogram or bar |
| Welch's t-test | `{ total, groupA, groupB }` | Cohen's d | box plot |
| One-way ANOVA | `{ total, perGroup[] }` | eta squared | box plot |
| Paired t-test | `{ pairs }` | Cohen's dz | histogram |
| Chi-square | `{ total }` | Cramer's V | table |
| Pearson and Spearman correlation | `{ pairs }` | r, rho | scatter |
| Linear regression | `{ pairs }` | R squared | scatter with fit |

Working well: a headline written from computed numbers only, a chart for every method, deterministic statistics, the follow-up context from Stage 8, a report action under each answer.

Problems found:

1. The method, the variables and the sample were only inside the collapsed Technical details. Group sizes for t-tests and ANOVA were never shown.
2. Significance appeared only as a p-value. Nothing said, in words, whether the result reached significance, or that significance is not clinical importance.
3. The limitations were hidden in the collapsed section.
4. Numbers used a different format from the PDF (2 decimals in the workspace, 3 in the PDF). Confidence intervals read "-0.15 – 0.536", which looks like a range of negative numbers.
5. Box plots did not show how many records each group held. Long group names could collide. Scatter tooltips showed unrounded values.
6. The question box gave generic guidance.

## Changes

- Every answer opens with a summary under the headline: method, variables in words ("Length of Stay by Delivery Mode"), the sample as the PDF writes it ("300 in total (Caesarean: 96, Vaginal: 204)"), exclusions, and for tests the verdict ("Not statistically significant at the 5% level") at the analysis's own alpha. The p-value is shown there unless the headline already quotes it.
- Each verdict carries one plain sentence. Significant: significance does not show clinical importance. Not significant: absence of evidence is not evidence of absence.
- Limitations are listed under the explanation. Technical details keep the method rationale, full-precision results, assumptions and the AI disclosure.
- `lib/workspace/stats-format.js` copies the PDF's `formatNumber` and `formatSampleSize`. A unit test runs both against the backend's own functions, and checks that the workspace and `findingRows` in the PDF state the same sample, p-value, interval and effect size for all eight methods.
- The number strip no longer repeats sample size or p-value. Intervals read "-0.15 to 0.536", as in the PDF.
- Box plots show "n = 96" under each group and shorten long labels (the full name is in the tooltip). Tooltips use the same number format.
- The question box suggests a question built from the selected dataset's own columns.

Considered and left out: labelling effect sizes as small, medium or large in the browser. On the benchmark t-test the backend explanation calls Cohen's d = 0.14 "small", while Cohen's thresholds call it negligible. Two labels on one answer would contradict each other.

## Backend limitations and the smallest changes that would help

1. Effect size magnitude. Add `results.effectSize.magnitude` in the analytics engine, from one documented set of thresholds, and pass it to the explanation prompt. The explanation, workspace and PDF then use one label.
2. Structured explanation. The interpretation is one paragraph. Returning `{ finding, meaning, caution }` from the explanation service would let the workspace show what was found and what it means as separate parts, without the browser rewriting AI text.
3. Analyses cannot be deleted, so every live test question stays in the organisation. A test-only cleanup route, or a flag that hides test analyses, would keep benchmark organisations tidy.
4. The PDF writes significance "at 0.05" whatever the analysis's alpha. Every analysis uses 0.05 today, so the two agree. If alpha ever becomes configurable, `findingRows` should read `methodology.alpha`.
