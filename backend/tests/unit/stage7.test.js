const { validateInterpretation, extractNumbers } = require("../../src/ai/interpretation.service");
const { safeFileName, contentDisposition } = require("../../src/utils/filename");
const { formatSampleSize, formatNumber, findingRows } = require("../../src/services/report-renderer");
const { qualitySummary } = require("../../src/services/dataset.service");

describe("number extraction", () => {
  test("ranges, thousands separators, percentages and names", () => {
    expect(extractNumbers("between 3-5 days").map((n) => n.value)).toEqual([3, 5]);
    expect(extractNumbers("a change of -2.5 units").map((n) => n.value)).toEqual([-2.5]);
    expect(extractNumbers("1,234 patients").map((n) => n.value)).toEqual([1234]);
    expect(extractNumbers("23.1% of rows")[0]).toMatchObject({ value: 23.1, percent: true, decimals: 1 });
    expect(extractNumbers("Q1, Ward3 and HbA1c")).toEqual([]);
  });
});

describe("explanation checks", () => {
  const ttest = {
    methodology: { variables: { outcome: "Length of Stay", group: "Ward" } },
    results: {
      sampleSize: { groupA: 96, groupB: 204, total: 300 },
      meanDifference: 1.234567,
      pValue: 0.012345,
      effectSize: { name: "Cohen's d", value: 0.231 },
      groups: [{ group: "Ward 2", mean: 3.365 }, { group: "Ward 7", mean: 2.131 }],
    },
  };
  const ok = (text, a = ttest, ctx) => validateInterpretation(text, a, ctx).ok;

  test("correct rounding to fewer decimals is accepted", () => {
    expect(ok("Ward 2 averaged about 3.4 days and ward 7 about 2.1 days.")).toBe(true);
    expect(ok("The mean difference was 1.2 days.")).toBe(true);
  });
  test("a proportion written as a percentage is accepted, any other percentage is not", () => {
    expect(ok("The effect size was 23.1% of a standard deviation.")).toBe(true);
    expect(ok("Stays were 40% longer.")).toBe(false);
  });
  test("numbers from group labels, variable names and the question are accepted", () => {
    expect(ok("Ward 2 and ward 7 were compared.")).toBe(true);
    expect(ok("Stays in 2026 were compared.", ttest, { question: "Did stays differ in 2026?" })).toBe(true);
  });
  test("a derived or invented number is still rejected and named", () => {
    const check = validateInterpretation("Ward 2 patients stayed 57.9% longer than ward 7.", ttest);
    expect(check).toMatchObject({ ok: false, code: "UNSUPPORTED_NUMBER", detail: ["57.9%"] });
    expect(ok("The difference was 87.3 days.")).toBe(false);
  });
  test("negated causal language is accepted, affirmative causal language is not", () => {
    expect(ok("This association does not prove that the ward causes longer stays.")).toBe(true);
    expect(ok("The data show association, not causation.")).toBe(true);
    expect(ok("A causal relationship cannot be established from these data.")).toBe(true);
    expect(ok("Causation should not be inferred.")).toBe(true);
    expect(ok("We cannot conclude a causal link.")).toBe(true);
    expect(ok("Being in ward 2 causes longer stays.")).toBe(false);
    expect(ok("This proves the ward effect.")).toBe(false);
    expect(ok("The difference is not large, but it shows the ward caused longer stays.")).toBe(false);
  });
  test("significance must agree with the p-value, with negation read per clause", () => {
    expect(ok("The difference is statistically significant.")).toBe(true);
    expect(ok("The difference is not statistically significant.")).toBe(false);
    expect(ok("The effect is small, but it is statistically significant.")).toBe(true);
    const flat = { ...ttest, results: { ...ttest.results, pValue: 0.4 } };
    expect(ok("The difference was not found to be statistically significant.", flat)).toBe(true);
    expect(ok("The difference is statistically significant.", flat)).toBe(false);
  });
  test("clinical advice is rejected", () => {
    expect(ok("Patients in ward 2 should be treated with a shorter care pathway.")).toBe(false);
    expect(ok("Clinicians should review these results with the full clinical picture.")).toBe(true);
  });
});

describe("download file names", () => {
  test("keeps the original name and fixes the extension", () => {
    expect(safeFileName("Ward stays 2026.csv", "CSV")).toBe("Ward stays 2026.csv");
    expect(safeFileName("Ward stays", "CSV")).toBe("Ward stays.csv");
    expect(safeFileName("Book1.XLSX", "XLSX")).toBe("Book1.xlsx");
    expect(safeFileName("data.csv", "XLSX")).toBe("data.csv.xlsx");
  });
  test("removes path parts, control and reserved characters", () => {
    expect(safeFileName("../../etc/passwd", "CSV")).toBe("etc-passwd.csv");
    expect(safeFileName("Ward A/B", "PDF")).toBe("Ward A-B.pdf");
    expect(safeFileName("..\\..\\secret.csv", "CSV")).not.toMatch(/\.\.|\\|\//);
    expect(safeFileName('a"b<c>d|e?f*g:h\u0007.csv', "CSV")).toBe("abcdefgh.csv");
    expect(safeFileName("...hidden.csv", "CSV")).toBe("hidden.csv");
    expect(safeFileName("", "CSV", "dataset")).toBe("dataset.csv");
    expect(safeFileName("x".repeat(400), "PDF").length).toBe(154);
  });
  test("Content-Disposition carries an ASCII fallback and the UTF-8 name", () => {
    expect(contentDisposition("Café report.pdf")).toBe(`attachment; filename="Caf_ report.pdf"; filename*=UTF-8''Caf%C3%A9%20report.pdf`);
  });
});

describe("report formatting", () => {
  test("sample sizes read as words, never JSON", () => {
    expect(formatSampleSize({ groupA: 96, groupB: 204, total: 300 }, { groups: [{ group: "Caesarean" }, { group: "Vaginal" }] })).toBe("300 in total (Caesarean: 96, Vaginal: 204)");
    expect(formatSampleSize({ pairs: 1250 })).toBe("1,250 complete pairs");
    expect(formatSampleSize({ total: 300 })).toBe("300 in total");
    expect(formatSampleSize({ total: 9, perGroup: [{ group: "A", n: 4 }, { group: "B", n: 5 }] })).toBe("9 in total (A: 4, B: 5)");
    expect(formatSampleSize({ valid: 298, excludedMissingOrInvalid: 2 })).toBe("298 valid values, 2 missing or invalid excluded");
    expect(formatSampleSize(42)).toBe("42 observations");
    expect(formatSampleSize({ odd: 3 })).toBe("Odd: 3");
  });
  test("values keep their precision for reading and tiny values are not shown as zero", () => {
    expect(formatNumber(3.364583)).toBe("3.365");
    expect(formatNumber(3245.678)).toBe("3,245.68");
    expect(formatNumber(0.00004)).toBe("0.00004");
    expect(formatNumber(null)).toBe("n/a");
  });
  test("finding rows name the test and state significance from the p-value", () => {
    const rows = Object.fromEntries(findingRows({ pValue: 0.0123, pValueDisplay: "0.0123", testStatistic: { name: "t", value: 2.5 }, degreesOfFreedom: { between: 2, within: 297 } }));
    expect(rows["p-value"]).toBe("0.0123 (statistically significant at 0.05)");
    expect(rows["Test statistic (t)"]).toBe("2.5");
    expect(rows["Degrees of freedom"]).toBe("2 between groups, 297 within groups");
  });
});

describe("dataset quality summary", () => {
  test("worst severity and counts", () => {
    expect(qualitySummary({ issues: [{ severity: "warning" }, { severity: "info" }, { severity: "warning" }], duplicateRows: 2 })).toEqual({
      level: "warning",
      counts: { critical: 0, warning: 2, info: 1 },
      issueCount: 3,
      duplicateRows: 2,
      malformedRows: 0,
    });
    expect(qualitySummary({ issues: [] }).level).toBe("clean");
    expect(qualitySummary(null)).toBeNull();
  });
});
