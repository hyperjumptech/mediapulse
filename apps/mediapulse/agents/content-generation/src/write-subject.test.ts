import { describe, expect, it } from "vitest";

import {
  buildSubjectFallback,
  COMPETITOR_ONLY_ISSUE_DIRECTIVE,
  buildSubjectPrompt,
  MAX_SUBJECT_LENGTH,
  newsletterSubjectSchema,
  resolveSubject,
  subjectRejection,
  SUBJECT_FALLBACK_TEXT,
  trimSubjectToBudget,
  truncateOnWordBoundary,
  WRITE_SUBJECT_SYSTEM_PROMPT,
} from "./write-subject.js";

describe("truncateOnWordBoundary", () => {
  it("returns text that already fits", () => {
    expect(
      truncateOnWordBoundary("Contoh Satu swings to H1 2026 profit", 48),
    ).toBe("Contoh Satu swings to H1 2026 profit");
  });

  it("cuts on a word boundary rather than mid-word", () => {
    const title = "Bank Contoh Mitra profits rise amid liquidity, MSME push";

    expect(truncateOnWordBoundary(title, MAX_SUBJECT_LENGTH)).toBe(
      "Bank Contoh Mitra profits rise amid liquidity",
    );
  });

  it("strips punctuation left dangling by the cut", () => {
    expect(
      truncateOnWordBoundary(
        "Contoh Dua Sales Reach Rp 19.47 Trillion in H1-2026 Results",
        MAX_SUBJECT_LENGTH,
      ),
    ).toBe("Contoh Dua Sales Reach Rp 19.47 Trillion in");
  });

  it("never splits a multi-byte character", () => {
    const title = `${"a".repeat(MAX_SUBJECT_LENGTH - 1)}🙂 tail`;
    const result = truncateOnWordBoundary(title, MAX_SUBJECT_LENGTH);

    expect(result).not.toContain("�");
    expect([...result].every((char) => char.codePointAt(0) !== 0xdfe2)).toBe(
      true,
    );
  });

  it("falls back to the clipped span when there is no space to cut on", () => {
    const result = truncateOnWordBoundary("a".repeat(80), 10);

    expect(result).toBe("a".repeat(10));
  });
});

describe("buildSubjectFallback", () => {
  it("uses the lead headline when it is clean", () => {
    expect(
      buildSubjectFallback([
        "Contoh Satu swings to H1 2026 profit",
        "MerekSatu holds share in Indonesia",
      ]),
    ).toBe("Contoh Satu swings to H1 2026 profit");
  });

  it("skips a headline carrying non-Latin script", () => {
    const titles = [
      "Contoh Tiga Wins ESG 2026 Award on Coal to绿色 Infrastructure",
      "Contoh Empat Revenue Grows 19.9%",
    ];

    expect(buildSubjectFallback(titles)).toBe(
      "Contoh Empat Revenue Grows 19.9%",
    );
  });

  it("returns the generic subject when every headline is unusable", () => {
    expect(buildSubjectFallback(["安全生产月", "四半期決算"])).toBe(
      SUBJECT_FALLBACK_TEXT,
    );
  });

  it("returns the generic subject for an empty issue", () => {
    expect(buildSubjectFallback([])).toBe(SUBJECT_FALLBACK_TEXT);
  });

  it("skips a stock-market headline", () => {
    expect(
      buildSubjectFallback([
        "Stock Recommendations for 20 November 2026: ZZAI, ZZAJ, ZZAC, ZZAQ",
        "MerekDua expands fiber network across Java",
      ]),
    ).toBe("MerekDua expands fiber network across Java");
  });

  it("never exceeds the subject budget", () => {
    const result = buildSubjectFallback([
      "Kementerian Contoh Energi dan Sumber Daya Accommodates 2026 RKAB Revision in a Measured Way",
    ]);

    expect(result.length).toBeLessThanOrEqual(MAX_SUBJECT_LENGTH);
    expect(result).toBe("Kementerian Contoh Energi dan Sumber Daya");
  });
});

describe("buildSubjectPrompt — issuer context and sections", () => {
  it("names the issuer so the writer can tell its news from a competitor's", () => {
    const prompt = buildSubjectPrompt(
      [
        {
          title: "ZZAL opens MerekTiga store",
          section: "dealsAndMovements",
        },
      ],
      { symbol: "ZZAD", name: "PT Contoh Lima Tbk." },
    );

    expect(prompt).toContain("This issue is for ZZAD (PT Contoh Lima Tbk.)");
  });

  it("labels each headline with the section it landed in", () => {
    const prompt = buildSubjectPrompt(
      [
        { title: "ZZAB H1 production rises", section: "issuerPerformance" },
        {
          title: "Contoh Enam Q2 profit up 39%",
          section: "competitiveLandscape",
        },
      ],
      { symbol: "ZZAB" },
    );

    expect(prompt).toContain("- [issuerPerformance] ZZAB H1 production rises");
    expect(prompt).toContain(
      "- [competitiveLandscape] Contoh Enam Q2 profit up 39%",
    );
  });

  it("omits the issuer line when no issuer identity is known", () => {
    const prompt = buildSubjectPrompt([{ title: "Coal price falls 1.25%" }]);

    expect(prompt).not.toContain("This issue is for");
    expect(prompt).toContain("- Coal price falls 1.25%");
  });

  it("still accepts bare title strings", () => {
    const prompt = buildSubjectPrompt(["Coal price falls 1.25%"], {
      symbol: "ZZAA",
    });

    expect(prompt).toContain("This issue is for ZZAA.");
    expect(prompt).toContain("- Coal price falls 1.25%");
  });
});

describe("newsletterSubjectSchema", () => {
  it("accepts a subject longer than the budget so the provider never truncates mid-word", () => {
    const long = "a".repeat(MAX_SUBJECT_LENGTH * 2);

    expect(newsletterSubjectSchema.parse({ subject: long }).subject).toBe(long);
  });
});

describe("trimSubjectToBudget", () => {
  it("drops a trailing function word left by the cut", () => {
    const cut =
      "Regulatory Moves Highlight Pharmacists' Role for Indonesian Pharma";

    expect(trimSubjectToBudget(cut)).toBe(
      "Regulatory Moves Highlight Pharmacists' Role",
    );
  });

  it("never returns a subject over the budget", () => {
    const overlong =
      "Example Universal Controls Gains Majority of ZZAL Shares After Tender";
    const result = trimSubjectToBudget(overlong);

    expect(result.length).toBeLessThanOrEqual(MAX_SUBJECT_LENGTH);
    expect(result).toBe("Example Universal Controls Gains Majority");
  });
});

describe("subjectRejection", () => {
  it("rejects a subject carrying non-Latin script", () => {
    expect(
      subjectRejection(
        "Sampel's H1 Revenue Rp75.9T with 6.2% Profit增长",
        ["Sampel Records Revenue of Rp75.9 Trillion in H1 2026"],
        { symbol: "ZZAQ" },
      ),
    ).toBe("non-latin-script");
  });

  it("rejects a subject naming the issuer when no shipped headline does", () => {
    expect(
      subjectRejection(
        "ZZAP Profit Up 111.3% as ZZAK Boosts Health Effort",
        [
          "Operating Profit Increased 111.3%, ZZAK Accelerates National Health Priority Agenda",
        ],
        { symbol: "ZZAP" },
      ),
    ).toBe("issuer-not-in-issue");
  });

  it("accepts a subject naming the issuer when a headline names it too", () => {
    expect(
      subjectRejection(
        "Andi Contoh Becomes Sole ZZAE Controller",
        ["Andi Contoh Officially Becomes Sole Controller of BCS (ZZAE)"],
        { symbol: "ZZAE" },
      ),
    ).toBeNull();
  });

  it("rejects a subject about foreign selling across the index", () => {
    expect(
      subjectRejection(
        "Foreign investors net sell Rp 947 M, ZZAF supports Indeks Contoh",
        [
          "Foreign Investors Net Sell Rp 947 M at Weekend, ZZAM, ZZAF and ZZAO Support Indeks Contoh",
        ],
        { symbol: "ZZAF" },
      ),
    ).toBe("stock-market");
  });

  it("accepts a subject about a competitor that never names the issuer", () => {
    expect(
      subjectRejection(
        "MerekSatu raises 2026 forecast on rides growth",
        ["MerekSatu Raises 2026 Forecast as Rides, Driver Numbers Grow"],
        { symbol: "ZZAG" },
      ),
    ).toBeNull();
  });
});

describe("resolveSubject", () => {
  it("trims an over-long subject to the budget on a word boundary", () => {
    const result = resolveSubject(
      "Contoh Gold Sales Hit 18 Tons as Export Rules Reverse",
      ["Contoh Gold Sales Reach 18 Tons in First Half of 2026"],
      { symbol: "ZZAB" },
    );

    expect(result.rejection).toBeNull();
    expect(result.subject).toBe(
      "Contoh Gold Sales Hit 18 Tons as Export Rules",
    );
    expect(result.subject.length).toBeLessThanOrEqual(MAX_SUBJECT_LENGTH);
  });

  it("falls back to a shipped headline when the subject misattributes a competitor's result", () => {
    const titles = [
      "Operating Profit Increased 111.3%, ZZAK Accelerates National Health Priority Agenda",
    ];
    const result = resolveSubject(
      "ZZAP Profit Up 111.3% as ZZAK Boosts Health Effort",
      titles,
      { symbol: "ZZAP" },
    );

    expect(result.rejection).toBe("issuer-not-in-issue");
    expect(result.subject).toBe("Operating Profit Increased 111.3%");
    expect(result.subject).not.toContain("ZZAP");
  });

  it("falls back when the subject carries non-Latin script", () => {
    const result = resolveSubject(
      "Sampel's H1 Revenue Rp75.9T with 6.2% Profit增长",
      ["Sampel Records Revenue of Rp75.9 Trillion in H1 2026"],
      { symbol: "ZZAQ" },
    );

    expect(result.rejection).toBe("non-latin-script");
    expect(result.subject).toBe(
      "Sampel Records Revenue of Rp75.9 Trillion in H1",
    );
  });

  it("falls back past a stock-market headline to the issuer's own news", () => {
    const result = resolveSubject(
      "Foreign investors net sell Rp 947 M, ZZAF supports Indeks Contoh",
      [
        "Foreign Investors Net Sell Rp 947 M at Weekend, ZZAM, ZZAF and ZZAO Support Indeks Contoh",
        "MerekDua expands fiber network across Java",
      ],
      { symbol: "ZZAF" },
    );

    expect(result.rejection).toBe("stock-market");
    expect(result.subject).toBe("MerekDua expands fiber network across Java");
  });

  it("returns the generic subject when the issue has no usable headline", () => {
    const result = resolveSubject("安全生产月", ["四半期決算"], {
      symbol: "ZZAQ",
    });

    expect(result.rejection).toBe("non-latin-script");
    expect(result.subject).toBe(SUBJECT_FALLBACK_TEXT);
  });
});

describe("WRITE_SUBJECT_SYSTEM_PROMPT", () => {
  it("ranks the issuer's own news above a competitor's", () => {
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain(
      "the issuer's own results or actions",
    );
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain(
      "a company in a different line of business from the issuer must never lead",
    );
  });

  it("requires naming a tension rather than hedging to a neutral verb", () => {
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain("name the specific tension");
  });
});

describe("WRITE_SUBJECT_SYSTEM_PROMPT on stock-market stories", () => {
  it("never lets a share-price, index, fund-flow or stock-pick story lead", () => {
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain(
      "A story about share prices, an index, foreign buying or selling, or analysts' stock picks is not news about the issuer and must never lead",
    );
  });
});

describe("trimSubjectToBudget cuts left by the 2026-08-31 batch", () => {
  it("drops a subordinating conjunction the budget cut a clause from", () => {
    expect(
      trimSubjectToBudget(
        "Bank Contoh Shares Keep Falling Despite Clarification",
      ),
    ).toBe("Bank Contoh Shares Keep Falling");
  });

  it("drops a lone participle left hanging after a comma", () => {
    expect(
      trimSubjectToBudget("MerekEmpat expands fiber network, boosting"),
    ).toBe("MerekEmpat expands fiber network");
  });

  it("drops the clause the budget cut after a comma", () => {
    expect(
      trimSubjectToBudget(
        "Operating Profit Increased 111.3%, ZZAK Accelerates National Health",
      ),
    ).toBe("Operating Profit Increased 111.3%");
  });

  it("keeps a deliberate two-part subject that fits the budget", () => {
    expect(trimSubjectToBudget("Spot price falls, reference rises")).toBe(
      "Spot price falls, reference rises",
    );
  });

  it("strips a run of dangling words rather than only the last one", () => {
    expect(trimSubjectToBudget("Coal output climbs over the")).toBe(
      "Coal output climbs",
    );
  });

  it("leaves a subject that already fits untouched", () => {
    expect(trimSubjectToBudget("Contoh posts Rp 6.91T profit in H1 2026")).toBe(
      "Contoh posts Rp 6.91T profit in H1 2026",
    );
  });
});

describe("WRITE_SUBJECT_SYSTEM_PROMPT", () => {
  it("refuses to soften a reported result into a possibility", () => {
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain(
      'write "rises 184%", never "may rise 184%"',
    );
    expect(WRITE_SUBJECT_SYSTEM_PROMPT).toContain(
      'Do not add "could", "may", or "set to" to something the headline states outright',
    );
  });
});

describe("buildSubjectPrompt competitor-only issues", () => {
  it("tells the writer to frame the subject as competitive intelligence when no headline names the issuer", () => {
    const prompt = buildSubjectPrompt(
      [
        { title: "Sampel's Normalized Profit Grows 6.2 Percent in H1 2026" },
        { title: "Contoh Delapan Extends ZZAH Stock Tender Offer at Rp 5,400" },
      ],
      { symbol: "ZZAN", name: "Contoh Tujuh" },
    );

    expect(prompt).toContain(COMPETITOR_ONLY_ISSUE_DIRECTIVE);
  });

  it("does not add the directive when a headline names the issuer", () => {
    const prompt = buildSubjectPrompt(
      [
        { title: "ZZAN Adds Investment Credit Facility up to Rp 4 Trillion" },
        { title: "Sampel's Normalized Profit Grows 6.2 Percent" },
      ],
      { symbol: "ZZAN", name: "Contoh Tujuh" },
    );

    expect(prompt).not.toContain(COMPETITOR_ONLY_ISSUE_DIRECTIVE);
  });

  it("does not treat a competitor brand containing the symbol as issuer coverage", () => {
    const prompt = buildSubjectPrompt(
      [
        {
          title:
            "ZzanRepublic and Sample Corp Indonesia Establish a Partnership",
        },
        { title: "ZzanRepublic Supports Connectivity for a Jakarta Match" },
      ],
      { symbol: "ZZAR", name: "Contoh Sembilan" },
    );

    expect(prompt).toContain(COMPETITOR_ONLY_ISSUE_DIRECTIVE);
  });

  it("adds nothing when the issue has no issuer context to compare against", () => {
    const prompt = buildSubjectPrompt([{ title: "Some headline" }], {});

    expect(prompt).not.toContain(COMPETITOR_ONLY_ISSUE_DIRECTIVE);
  });
});

describe("trimSubjectToBudget never leaves half a clause after a comma", () => {
  it("does not leave a ticker reading as the object of the first clause", () => {
    expect(
      trimSubjectToBudget(
        "Foreign investors net sell Rp 947 M, ZZAF supports Indeks Contoh",
      ),
    ).toBe("Foreign investors net sell Rp 947 M");
  });

  it("keeps the word cut when too little would stand before the comma", () => {
    expect(
      trimSubjectToBudget(
        "Sampel, MD merge fiber units in Rp 10 trillion deal",
      ),
    ).toBe("Sampel, MD merge fiber units in Rp 10 trillion");
  });

  it("ignores a thousands separator when looking for a clause comma", () => {
    expect(
      trimSubjectToBudget(
        "Contoh ships 1,250 tons of nickel ore to smelters in Sulawesi",
      ),
    ).toBe("Contoh ships 1,250 tons of nickel ore");
  });

  it("leaves a two-part subject that fits the budget whole", () => {
    expect(
      trimSubjectToBudget("MerekLima profit rises 12%, ARPU holds steady"),
    ).toBe("MerekLima profit rises 12%, ARPU holds steady");
  });
});
