import { describe, expect, it, vi } from "vitest";

import {
  ARTICLE_CLASS_IRIS,
  MAX_INGESTION_CONTENT_LENGTH,
  MAX_INGESTION_FACT_LENGTH,
  MAX_IRIS_PER_QUERY,
  articleFiguresQuery,
  articlePointsQuery,
  buildIngestionRequest,
  createOrganonIngestionClient,
  linksWrittenBy,
  listedCompaniesAmongQuery,
  listedCompaniesByTickerQuery,
  type IngestionArticle,
} from "./organon-ingestion-client";

const MP = "https://mediapulse.hyperjump.tech/ontology#";
const DCTERMS = "http://purl.org/dc/terms/";
const PUBLISHER_IRI = "https://mediapulse.hyperjump.tech/id/publisher-example";
const SUBSIDIARY_IRI = "https://mediapulse.hyperjump.tech/id/zzaa";
const PARENT_IRI = "https://mediapulse.hyperjump.tech/id/zzab";

const article = (
  overrides: Partial<IngestionArticle> = {},
): IngestionArticle => ({
  canonicalUrl: "https://news.example.co.id/news/contoh-satu-buka-gerai",
  url: "https://news.example.co.id/news/contoh-satu-buka-gerai?utm_source=google",
  title: "Contoh Satu buka 50 gerai MerekSatu baru",
  description: "ZZAA membuka 50 gerai baru.",
  content: "Isi artikel.",
  publishedAt: "2026-11-14T01:30:00.000Z",
  registrableDomain: "example.co.id",
  publisherIri: PUBLISHER_IRI,
  placedForIris: [SUBSIDIARY_IRI, PARENT_IRI],
  ...overrides,
});

const sparqlResponse = (bindings: unknown[]) =>
  new Response(JSON.stringify({ head: { vars: [] }, results: { bindings } }), {
    status: 200,
    headers: { "content-type": "application/sparql-results+json" },
  });

const literal = (value: string) => ({ type: "literal", value });
const uri = (value: string) => ({ type: "uri", value });
const boolean = (value: boolean) => ({
  type: "literal",
  datatype: "http://www.w3.org/2001/XMLSchema#boolean",
  value: String(value),
});

const ID = "https://mediapulse.hyperjump.tech/id/";
const SUBSIDIARY = `${ID}zzaa`;
const PARENT = `${ID}zzab`;
const PARTNER = `${ID}sample-corp`;

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const createClient = (fetchImpl: typeof fetch) =>
  createOrganonIngestionClient({
    baseUrl: "https://organon.example/",
    apiKey: "ingestion_key",
    timeoutMs: 1000,
    fetchImpl,
  });

describe("buildIngestionRequest", () => {
  it("puts the date and publisher in a header the model reads, ahead of the snippet and body, and leaves the placed tickers out of it", () => {
    const request = buildIngestionRequest(article());

    expect(request.content).toBe(
      [
        "# Contoh Satu buka 50 gerai MerekSatu baru",
        "",
        "- Published: 2026-11-14T01:30:00.000Z",
        "- Publisher: example.co.id",
        "",
        "ZZAA membuka 50 gerai baru.",
        "",
        "Isi artikel.",
      ].join("\n"),
    );
    expect(request.sourceClassIri).toBe(`${MP}DataSource`);
    expect(request.classIris).toEqual(ARTICLE_CLASS_IRIS);
    expect(request.classIris).toHaveLength(16);
    expect(request.classIris).toContain(`${MP}ArticlePoint`);
    expect(request.classIris).toContain(`${MP}Regulator`);
    expect(request.classIris).not.toContain(`${MP}GovernmentBody`);
    expect(
      request.classIris.filter((iri) =>
        iri.startsWith("http://www.w3.org/ns/oa#"),
      ),
    ).toEqual([]);
  });

  it("sends the article's facts for its Data source, with the listed company of each placed ticker and no byline", () => {
    const request = buildIngestionRequest(article());

    expect(request.metadata).toEqual([
      {
        predicate: `${MP}canonicalUrl`,
        value: "https://news.example.co.id/news/contoh-satu-buka-gerai",
      },
      {
        predicate: `${MP}url`,
        value:
          "https://news.example.co.id/news/contoh-satu-buka-gerai?utm_source=google",
      },
      {
        predicate: `${DCTERMS}title`,
        value: "Contoh Satu buka 50 gerai MerekSatu baru",
      },
      {
        predicate: `${DCTERMS}description`,
        value: "ZZAA membuka 50 gerai baru.",
      },
      { predicate: `${MP}publishedAt`, value: "2026-11-14T01:30:00.000Z" },
      { predicate: `${MP}sourceKind`, iri: `${MP}SourceNews` },
      { predicate: `${DCTERMS}publisher`, iri: PUBLISHER_IRI },
      { predicate: `${MP}placedFor`, iri: SUBSIDIARY_IRI },
      { predicate: `${MP}placedFor`, iri: PARENT_IRI },
    ]);
  });

  it("sends each placed-for company once", () => {
    const request = buildIngestionRequest(
      article({ placedForIris: [SUBSIDIARY_IRI, SUBSIDIARY_IRI] }),
    );

    expect(
      request.metadata.filter((fact) => fact.predicate === `${MP}placedFor`),
    ).toEqual([{ predicate: `${MP}placedFor`, iri: SUBSIDIARY_IRI }]);
  });

  it("leaves out the facts and header lines Mediapulse has no value for", () => {
    const request = buildIngestionRequest(
      article({
        description: null,
        publishedAt: null,
        publisherIri: null,
        placedForIris: [],
      }),
    );

    expect(request.content).not.toContain("- Published:");
    expect(request.metadata.map((fact) => fact.predicate)).toEqual([
      `${MP}canonicalUrl`,
      `${MP}url`,
      `${DCTERMS}title`,
      `${MP}sourceKind`,
    ]);
  });

  it("cuts the body, never the header, to stay within Organon's content limit", () => {
    const request = buildIngestionRequest(
      article({ content: "x".repeat(MAX_INGESTION_CONTENT_LENGTH) }),
    );

    expect(request.content).toHaveLength(MAX_INGESTION_CONTENT_LENGTH);
    expect(request.content.startsWith("# Contoh Satu")).toBe(true);
  });

  it("cuts a long title and description to the lengths Organon accepts", () => {
    const request = buildIngestionRequest(
      article({ title: "t".repeat(400), description: "d".repeat(3_000) }),
    );

    expect(request.title).toHaveLength(255);
    const description = request.metadata.find(
      (fact) => fact.predicate === `${DCTERMS}description`,
    );
    expect(
      description && "value" in description && description.value,
    ).toHaveLength(MAX_INGESTION_FACT_LENGTH);
  });
});

describe("createOrganonIngestionClient", () => {
  it("finds a publisher by its registrable domain", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          head: { vars: ["publisher"] },
          results: {
            bindings: [{ publisher: { type: "uri", value: PUBLISHER_IRI } }],
          },
        },
        200,
      ),
    );

    const iri = await createClient(fetchImpl).findPublisherIri("example.co.id");

    expect(iri).toBe(PUBLISHER_IRI);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://organon.example/api/v1/sparql?inferred=true");
    expect(init?.body).toContain('mp:registrableDomain "example.co.id"');
  });

  it("never puts a value that isn't a domain into the publisher query", async () => {
    const fetchImpl = vi.fn<typeof fetch>();

    const iri = await createClient(fetchImpl).findPublisherIri('evil" } #');

    expect(iri).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("creates a publisher and returns its IRI from the instance id", async () => {
    const id = Buffer.from(PUBLISHER_IRI).toString("base64url");
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ id }, 201));

    const iri = await createClient(fetchImpl).createPublisher({
      registrableDomain: "example.co.id",
      label: "example.co.id",
    });

    expect(iri).toBe(PUBLISHER_IRI);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://organon.example/api/v1/instances");
    expect(JSON.parse(String(init?.body))).toEqual({
      classIri: `${MP}Publisher`,
      label: "example.co.id",
      values: [{ predicate: `${MP}registrableDomain`, value: "example.co.id" }],
    });
    expect(init?.headers).toEqual({
      authorization: "Bearer ingestion_key",
      accept: "application/json",
      "content-type": "application/json",
    });
  });

  it("starts a job and returns its id", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse({ jobs: [{ id: "job-1", status: "queued" }] }, 202),
      );
    const request = buildIngestionRequest(article());

    const result = await createClient(fetchImpl).startIngestion(request);

    expect(result).toEqual({ jobId: "job-1" });
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://organon.example/api/v1/ingestion");
    expect(JSON.parse(String(init?.body))).toEqual(request);
  });

  it("reports the status and body when Organon refuses a job", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        jsonResponse({ error: "No Concepts version is published." }, 422),
      );

    await expect(
      createClient(fetchImpl).startIngestion(buildIngestionRequest(article())),
    ).rejects.toThrow(
      'Organon answered 422 to an ingestion job: {"error":"No Concepts version is published."}',
    );
  });

  it("lists failed jobs with the article each one was for", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse(
        {
          jobs: [
            {
              id: "job-1",
              status: "failed",
              error: "Provider timed out",
              finishedAt: "2026-11-17T02:00:00.000Z",
              metadata: [
                {
                  predicate: `${MP}canonicalUrl`,
                  value:
                    "https://news.example.co.id/news/contoh-satu-buka-gerai",
                },
              ],
            },
          ],
          nextCursor: "cursor-2",
        },
        200,
      ),
    );

    const page = await createClient(fetchImpl).listFailedJobs({
      cursor: "cursor-1",
    });

    expect(page).toEqual({
      jobs: [
        {
          id: "job-1",
          error: "Provider timed out",
          canonicalUrl:
            "https://news.example.co.id/news/contoh-satu-buka-gerai",
          finishedAt: "2026-11-17T02:00:00.000Z",
        },
      ],
      nextCursor: "cursor-2",
    });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://organon.example/api/v1/ingestion/jobs?status=failed&limit=100&cursor=cursor-1",
    );
  });

  it("retries a failed job, and says when Organon won't retry it", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ job: { id: "job-1" } }, 202))
      .mockResolvedValueOnce(jsonResponse({ error: "can't be retried" }, 409))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500));
    const client = createClient(fetchImpl);

    await expect(client.retryJob("job-1")).resolves.toBe("retried");
    await expect(client.retryJob("job-2")).resolves.toBe("not-retryable");
    await expect(client.retryJob("job-3")).rejects.toThrow(
      "Organon answered 500 to a retry of job job-3",
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://organon.example/api/v1/ingestion/jobs/job-1/retry",
    );
  });

  it("reads a job's status, the links it wrote, whether it was cut off and whether it read nothing, and returns null for a job this key never started", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            job: {
              id: "job-1",
              status: "completed",
              result: {
                instances: [
                  {
                    ref: "zzaa",
                    existingIri: SUBSIDIARY,
                    classIri: `${MP}ListedCompany`,
                    label: "Contoh Satu",
                    values: [
                      { predicate: `${MP}partnersWith`, ref: "sample-corp" },
                      { predicate: `${MP}ticker`, value: "ZZAA" },
                    ],
                    matches: [],
                    issues: null,
                  },
                  {
                    ref: "sample-corp",
                    classIri: `${MP}Company`,
                    label: "Sample Corp",
                    values: [],
                    matches: [],
                    issues: null,
                  },
                ],
                added: {
                  created: [
                    {
                      ref: "sample-corp",
                      id: "s",
                      iri: PARTNER,
                      label: "Sample Corp",
                    },
                  ],
                  updated: [],
                  linked: [],
                  conflicts: [],
                  skipped: [],
                  warnings: [],
                  message: null,
                },
              },
            },
          },
          200,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse({ job: { id: "job-2", status: "running" } }, 200),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            job: {
              id: "job-5",
              status: "completed",
              result: { instances: "?", isPartial: true },
            },
          },
          200,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            job: {
              id: "job-6",
              status: "completed",
              result: { instances: [], added: null, warnings: [] },
            },
          },
          200,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "Job not found." }, 404))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500));
    const client = createClient(fetchImpl);

    await expect(client.getJob("job-1")).resolves.toEqual({
      status: "completed",
      writtenLinks: [
        {
          subject: SUBSIDIARY,
          predicate: `${MP}partnersWith`,
          object: PARTNER,
        },
      ],
      isPartial: false,
      isEmptyRead: false,
    });
    await expect(client.getJob("job-2")).resolves.toEqual({
      status: "running",
      writtenLinks: [],
      isPartial: false,
      isEmptyRead: false,
    });
    await expect(client.getJob("job-5")).resolves.toEqual({
      status: "completed",
      writtenLinks: null,
      isPartial: true,
      isEmptyRead: false,
    });
    await expect(client.getJob("job-6")).resolves.toEqual({
      status: "completed",
      writtenLinks: [],
      isPartial: false,
      isEmptyRead: true,
    });
    await expect(client.getJob("job-3")).resolves.toBeNull();
    await expect(client.getJob("job-4")).rejects.toThrow(
      "Organon answered 500 to a read of job job-4",
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://organon.example/api/v1/ingestion/jobs/job-1",
    );
  });

  it("reads back the request a job was sent with, and returns null once its text is gone or the job is unknown", async () => {
    const metadata = [
      { predicate: `${MP}canonicalUrl`, value: "https://news.example.co.id/a" },
      { predicate: `${MP}placedFor`, iri: SUBSIDIARY },
    ];
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse(
          {
            job: {
              id: "job-1",
              name: "Contoh Satu buka gerai",
              status: "completed",
              sourceClassIri: `${MP}DataSource`,
              metadata,
              result: {
                instances: [],
                source: { kind: "text", text: "# Contoh Satu buka gerai" },
              },
            },
          },
          200,
        ),
      )
      .mockResolvedValueOnce(
        jsonResponse(
          {
            job: {
              id: "job-2",
              name: "Gone",
              status: "completed",
              sourceClassIri: `${MP}DataSource`,
              metadata,
              result: { instances: [], source: { kind: "text", text: null } },
            },
          },
          200,
        ),
      )
      .mockResolvedValueOnce(jsonResponse({ error: "Job not found." }, 404))
      .mockResolvedValueOnce(jsonResponse({ error: "boom" }, 500));
    const client = createClient(fetchImpl);

    await expect(client.readJobRequest("job-1")).resolves.toEqual({
      title: "Contoh Satu buka gerai",
      content: "# Contoh Satu buka gerai",
      sourceClassIri: `${MP}DataSource`,
      classIris: ARTICLE_CLASS_IRIS,
      metadata,
    });
    await expect(client.readJobRequest("job-2")).resolves.toBeNull();
    await expect(client.readJobRequest("job-3")).resolves.toBeNull();
    await expect(client.readJobRequest("job-4")).rejects.toThrow(
      "Organon answered 500 to a read of job job-4",
    );
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(
      "https://organon.example/api/v1/ingestion/jobs/job-1?includeText=true",
    );
  });

  it("groups an article's points with their tickers, quote and relation, and reads its figures from the history", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      String(input).includes("provenance=true")
        ? sparqlResponse([
            {
              figure: uri("https://mediapulse.hyperjump.tech/id/figure-1"),
              label: literal("ZZAA revenue 9M 2026"),
              currency: uri(`${MP}CurrencyIDR`),
              currencyCode: literal("IDR"),
              hasPoint: boolean(false),
            },
            {
              figure: uri("https://mediapulse.hyperjump.tech/id/figure-2"),
              label: literal("Example Holdings revenue 1H 2026"),
              currency: uri(`${MP}CurrencySAR`),
              hasPoint: boolean(true),
            },
            {
              figure: uri("https://mediapulse.hyperjump.tech/id/figure-3"),
              currency: uri(`${MP}CurrencySGD`),
              currencyCode: literal("SGD"),
              hasPoint: boolean(true),
            },
          ])
        : sparqlResponse([
            {
              point: uri("https://mediapulse.hyperjump.tech/id/p-1"),
              ticker: literal("ZZAA"),
              quote: literal("ZZAA merupakan anak usaha ZZAB"),
              about: uri(SUBSIDIARY),
              relationObject: uri(PARENT),
              statesRelation: literal(`${MP}subsidiaryOf`),
            },
            {
              point: uri("https://mediapulse.hyperjump.tech/id/p-1"),
              ticker: literal("ZZAB"),
              quote: literal("ZZAA merupakan anak usaha ZZAB"),
              about: uri(SUBSIDIARY),
              relationObject: uri(PARENT),
              statesRelation: literal(`${MP}subsidiaryOf`),
            },
            { point: uri("https://mediapulse.hyperjump.tech/id/p-2") },
          ]),
    );
    const client = createClient(fetchImpl);

    const evidence = await client.articleEvidence(article().canonicalUrl);

    expect(evidence).toEqual({
      points: [
        {
          iri: "https://mediapulse.hyperjump.tech/id/p-1",
          tickerSymbols: ["ZZAA", "ZZAB"],
          quote: "ZZAA merupakan anak usaha ZZAB",
          about: [SUBSIDIARY],
          relationObjects: [PARENT],
          statesRelation: `${MP}subsidiaryOf`,
        },
        {
          iri: "https://mediapulse.hyperjump.tech/id/p-2",
          tickerSymbols: [],
          quote: null,
          about: [],
          relationObjects: [],
          statesRelation: null,
        },
      ],
      figuresWithoutPoint: [
        {
          iri: "https://mediapulse.hyperjump.tech/id/figure-1",
          label: "ZZAA revenue 9M 2026",
        },
      ],
      figuresInCurrency: [
        {
          iri: "https://mediapulse.hyperjump.tech/id/figure-2",
          label: "Example Holdings revenue 1H 2026",
          currency: "CurrencySAR",
        },
        {
          iri: "https://mediapulse.hyperjump.tech/id/figure-3",
          label: null,
          currency: "SGD",
        },
      ],
    });
    const urls = fetchImpl.mock.calls.map(([input]) => String(input)).sort();
    expect(urls).toEqual([
      "https://organon.example/api/v1/sparql?inferred=true",
      "https://organon.example/api/v1/sparql?provenance=true",
    ]);
  });
});

describe("article evidence queries", () => {
  it("compare the canonical URL as a string, escaped so a URL can't break the query", () => {
    const url = 'https://example.com/a"b\\c';

    expect(articlePointsQuery(url)).toContain(
      'FILTER(STR(?url) = "https://example.com/a\\"b\\\\c")',
    );
    expect(articleFiguresQuery(url)).toContain(
      'FILTER(STR(?url) = "https://example.com/a\\"b\\\\c")',
    );
  });

  it("find an article's points through the article they name", () => {
    const query = articlePointsQuery(article().canonicalUrl);

    expect(query).toContain(
      "?point a mp:ArticlePoint ; mp:inArticle ?source .",
    );
    expect(query).toContain("OPTIONAL { ?point mp:quote ?quote }");
  });

  it("find figures through the article's versions, with their currency and whether a point is about them", () => {
    const query = articleFiguresQuery(article().canonicalUrl);

    expect(query).toContain("?version dcterms:isVersionOf ?source .");
    expect(query).toContain("prov:specializationOf ?figure .");
    expect(query).toContain(
      "OPTIONAL { ?currency skos:notation ?currencyCode }",
    );
    expect(query).toContain(
      "?point a mp:ArticlePoint ; mp:about ?figure ; mp:inArticle ?source .",
    );
  });
});

describe("linksWrittenBy", () => {
  const item = (
    ref: string,
    values: { predicate: string; value?: string; ref?: string }[],
    existingIri?: string,
  ) => ({ ref, existingIri, values });
  const added = (overrides: Record<string, unknown> = {}) => ({
    created: [],
    updated: [],
    linked: [],
    skipped: [],
    rejected: [],
    ...overrides,
  });

  it("resolves refs to the instances the job created, updated or matched, and keeps IRI values", () => {
    const links = linksWrittenBy({
      instances: [
        item("zzaa", [
          { predicate: `${MP}partnersWith`, ref: "sample-corp" },
          { predicate: `${MP}subsidiaryOf`, value: PARENT },
          { predicate: `${MP}ticker`, value: "ZZAA" },
        ]),
        item("sample-corp", [
          { predicate: `${MP}competesWith`, ref: "example-holdings" },
        ]),
      ],
      added: added({
        updated: [{ ref: "zzaa", iri: SUBSIDIARY }],
        linked: [{ ref: "sample-corp", iri: PARTNER }],
      }),
    });

    expect(links).toEqual([
      { subject: SUBSIDIARY, predicate: `${MP}partnersWith`, object: PARTNER },
      { subject: SUBSIDIARY, predicate: `${MP}subsidiaryOf`, object: PARENT },
    ]);
  });

  it("leaves out skipped items, rejected values and values that aren't IRIs", () => {
    const links = linksWrittenBy({
      instances: [
        item(
          "zzaa",
          [
            { predicate: `${MP}primaryCompetitor`, value: PARTNER },
            { predicate: `${MP}partnersWith`, value: "<bad> iri" },
          ],
          SUBSIDIARY,
        ),
        item(
          "sample-corp",
          [{ predicate: `${MP}partnersWith`, value: SUBSIDIARY }],
          PARTNER,
        ),
      ],
      added: added({
        skipped: [{ ref: "sample-corp" }],
        rejected: [
          {
            ref: "zzaa",
            fieldErrors: { [`${MP}primaryCompetitor`]: ["curated"] },
          },
        ],
      }),
    });

    expect(links).toEqual([]);
  });

  it("returns nothing for an extract job or a job with no result", () => {
    expect(linksWrittenBy(null)).toEqual([]);
    expect(
      linksWrittenBy({
        instances: [
          item(
            "zzaa",
            [{ predicate: `${MP}partnersWith`, value: PARTNER }],
            SUBSIDIARY,
          ),
        ],
        added: null,
      }),
    ).toEqual([]);
  });
});

describe("market relations and listed companies", () => {
  it("maps each market relation to itself and its inverses", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      sparqlResponse([
        { relation: uri(`${MP}competesWith`) },
        { relation: uri(`${MP}parentOf`), inverse: uri(`${MP}subsidiaryOf`) },
        { relation: uri(`${MP}subsidiaryOf`), inverse: uri(`${MP}parentOf`) },
      ]),
    );
    const client = createClient(fetchImpl);

    const relations = await client.marketRelations();

    expect(relations).toEqual(
      new Map([
        [`${MP}competesWith`, new Set([`${MP}competesWith`])],
        [`${MP}parentOf`, new Set([`${MP}parentOf`, `${MP}subsidiaryOf`])],
        [`${MP}subsidiaryOf`, new Set([`${MP}subsidiaryOf`, `${MP}parentOf`])],
      ]),
    );
  });

  it("asks which IRIs are listed companies in batches, once per IRI, skipping values that aren't IRIs", async () => {
    const iris = Array.from(
      { length: MAX_IRIS_PER_QUERY + 1 },
      (_, index) => `${ID}company-${index}`,
    );
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      sparqlResponse([{ company: uri(`${ID}company-0`) }]),
    );
    const client = createClient(fetchImpl);

    const listed = await client.listedCompaniesAmong([
      ...iris,
      iris[0] ?? "",
      "not an iri",
    ]);

    expect(listed).toEqual(new Set([`${ID}company-0`]));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("puts each IRI in the VALUES list", () => {
    expect(listedCompaniesAmongQuery([SUBSIDIARY, PARENT])).toContain(
      `VALUES ?company { <${SUBSIDIARY}> <${PARENT}> }`,
    );
  });

  it("finds the listed company for each ticker in batches, once per symbol", async () => {
    const symbols = Array.from(
      { length: MAX_IRIS_PER_QUERY + 1 },
      (_, index) => `T${index}`,
    );
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      sparqlResponse([
        { ticker: literal("ZZAA"), company: uri(SUBSIDIARY) },
        { ticker: literal("ZZAB"), company: uri(PARENT) },
      ]),
    );
    const client = createClient(fetchImpl);

    const companies = await client.listedCompanyIrisByTicker([
      ...symbols,
      "T0",
    ]);

    expect(companies).toEqual(
      new Map([
        ["ZZAA", SUBSIDIARY],
        ["ZZAB", PARENT],
      ]),
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("never puts a value that isn't a ticker symbol into the ticker query", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sparqlResponse([]));
    const client = createClient(fetchImpl);

    const companies = await client.listedCompanyIrisByTicker([
      'ZZAA" } ?x ?y ?z . {',
      "zzaa",
      "",
    ]);

    expect(companies).toEqual(new Map());
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps one company per ticker, the same one every run", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      sparqlResponse([
        { ticker: literal("ZZAA"), company: uri(`${ID}zzaa-2`) },
        { ticker: literal("ZZAA"), company: uri(`${ID}zzaa-1`) },
      ]),
    );
    const client = createClient(fetchImpl);

    const companies = await client.listedCompanyIrisByTicker(["ZZAA"]);

    expect(companies).toEqual(new Map([["ZZAA", `${ID}zzaa-1`]]));
  });

  it("looks tickers up in stated triples only, without inference", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => sparqlResponse([]));
    const client = createClient(fetchImpl);

    await client.listedCompanyIrisByTicker(["ZZAA"]);

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe("https://organon.example/api/v1/sparql");
  });

  it("keeps the stated listed company when a company linked to it with sameAs would sort first", async () => {
    const sameAsPartner = `${ID}contoh-satu`;
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      sparqlResponse(
        String(input).includes("inferred=true")
          ? [
              { ticker: literal("ZZAA"), company: uri(SUBSIDIARY) },
              { ticker: literal("ZZAA"), company: uri(sameAsPartner) },
            ]
          : [{ ticker: literal("ZZAA"), company: uri(SUBSIDIARY) }],
      ),
    );
    const client = createClient(fetchImpl);

    const companies = await client.listedCompanyIrisByTicker(["ZZAA"]);

    expect(sameAsPartner < SUBSIDIARY).toBe(true);
    expect(companies).toEqual(new Map([["ZZAA", SUBSIDIARY]]));
  });

  it("puts each symbol in the VALUES list as a quoted string", () => {
    expect(listedCompaniesByTickerQuery(["ZZAA", "ZZAB"])).toContain(
      'VALUES ?ticker { "ZZAA" "ZZAB" }',
    );
  });
});
