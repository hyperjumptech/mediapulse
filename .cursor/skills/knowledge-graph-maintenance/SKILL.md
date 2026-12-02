---
name: knowledge-graph-maintenance
description: Review, fix and evaluate what knowledge-ingestion put in the MediaPulse knowledge graph in Organon. Use when reading the nightly Knowledge Graph Ingestion report, when a fact in the graph is wrong or an article should be removed, when the user asks to correct, remove or improve knowledge graph data, or when running the knowledge graph eval.
---

# Knowledge graph maintenance

The nightly **Knowledge Graph Ingestion** run (agent `knowledge-ingestion`) sends analyzed articles to the MediaPulse project in Organon, where the Ingestion model reads them. This skill covers what happens after: reading the run's report, finding what went wrong, fixing it with the user's approval, judging quality in an eval, and turning each mistake into a change that stops it happening again.

The ingestion contract is the Organon developer page `how-to-ingest-articles`. The agent is described in `dev-docs/docs/mediapulse/apps/agents/knowledge-ingestion.mdx`.

## Access

| What         | How                                                                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nightly runs | Hermes MCP, prod profile: `hermes_list_schedules` with `q: "Knowledge Graph Ingestion"`, then `hermes_list_schedule_executions` and `hermes_get_schedule_execution`. The invocation's `agentResponse.details` is the report.                    |
| The graph    | The `organon-mediapulse-prod` MCP: `run_sparql_query`, `get_instance`, `update_instance`, `delete_instance`, `search_instances`.                                                                                                                |
| Nightly jobs | An MCP server on the ingestion key, `organon-mediapulse-ingestion` where it's set up: `list_ingestion_jobs` lists the jobs newest first, each named by its article's title, and `get_ingestion_job` reads one job's usage, warnings and result. |
| Article text | The Mediapulse database, read only. The user supplies `MEDIAPULSE_DATABASE_URL` for the session. Pass it as an environment variable, open every transaction with `BEGIN READ ONLY`, and never write it to a file, a memory or a commit.         |

Jobs are visible only to the key that started them. The `organon-mediapulse-prod` key isn't the ingestion key, so its `list_ingestion_jobs` won't show the nightly jobs. Without a server on the ingestion key, use the run report and SPARQL instead.

## Safety rules

- **Read before writing.** Look at an instance with `get_instance` before any `update_instance`, and list what an article touched before any delete.
- **Every write needs the user's approval for that item.** Show what will be deleted or changed and why, then wait. A decision about one article doesn't cover the next.
- **Never edit curated profile fields.** On `mp:ListedCompany` these are marked `organon:notFromIngestion`: company overview, business operation, sector and classification, IDX sector, alternative titles, description, ambiguous names and primary competitors. People curate them, and ingestion can't change them either.
- **Never store an IRI.** IRIs differ per environment. Look them up each time.
- **`update_instance` replaces every value of a property you send.** To drop one of several values, send the ones that stay. To clear a property, send it once with an empty value.
- **Report what you changed** at the end: each delete and update, with the article it came from.

## 1. Read the nightly report

`details` on the invocation holds:

- `sent`, `failed` and `failures`: sends Organon refused. Several with the same error usually mean a config problem, not an article problem.
- `jobsFailed` and `jobFailures`: jobs Organon accepted that had already failed by the end of the run, with each error. Several with the same provider error, such as one about credits, mean the Ingestion model's provider account needs attention, not the articles. Jobs that fail later aren't counted here, so also list the night's jobs on the ingestion key.
- `sweep`: failed jobs that were retried. Since knowledge-ingestion 2.2.0 only jobs that failed before the run started are retried; `failedSinceRunStarted` counts the ones left for the next night. `notRetryable` jobs need a look in the Organon dashboard.
- `emptyReadRetries`: since knowledge-ingestion 2.5.0, each empty read the evidence check found (`evidence.emptyReads`) is sent once more, as a new job with the same text, title and metadata. `claimed`, `resent` and `failed` count them, and `failed` means Organon no longer had the job's text or the send failed. An article gets one second send at most, so an article empty again the next night needs Read again in the Organon dashboard.
- `evidence`: the check on every earlier send whose job has finished and hasn't been checked yet. Since knowledge-ingestion 2.3.0 each send carries a checked mark, so a job that ran late or was retried by the sweep is checked on the first night after it finishes. `sends` counts the unchecked sends read and `marked` the ones marked as checked. Before 2.3.0 the check covered only the sends from the 24 hours before the run.
  - `quotesNotInText`: the model paraphrased instead of copying. Closing punctuation and quote marks at the end of a quote are ignored, so a count here is a real rewording.
  - `pointsMissingTicker`: a point isn't filed under every ticker the article was sent for. Since knowledge-ingestion 2.1.0 the tickers are derived from the article, so a count here means a ticker the graph has no listed company for (the run's `unknownTickers` names it) or a point read before 2.1.0.
  - `pointsUnderUnplacedTicker`: a point is filed under a ticker the article wasn't sent for, such as a namesake company. Since 2.1.0 the model doesn't choose a point's ticker, so this should read 0. A count means a point read before 2.1.0 or a hand edit.
  - `figuresWithoutPoint`: a figure no sentence supports.
  - `emptyReads`: a completed job stored nothing because the model's answer had no instances at all, not even the Data source. ScaleDown Extract does this now and then, and a second read of the same article can fill it. Since knowledge-ingestion 2.5.0 the run sends each one again (see `emptyReadRetries`), so it isn't counted under `withoutPoints` as well.
  - `withoutPoints`: a completed job left the article with nothing. An article deleted by hand shows up here the next night. That's expected. A long article here, or one with only a few points, may be a cut-off read: check `partialJobs` (see Recurring causes in step 3).
  - `listedCompanyValuesWithoutPoint`: the job added a market relation to or from a listed company, such as an owner or a competitor, that no point in the article states. Check the quote with step 2. If the article never says it, it is a wrong link: remove the value as in step 3.
  - `figuresInOtherCurrency`: a figure in a currency other than IDR or USD. Often the article is about a company abroad with a similar name or code, a wrong placement in step 3.
  - `partialJobs`: jobs whose answer was cut off at the output limit, so some items may be missing. Their articles are still checked. See Cut-off read under Recurring causes in step 3.
  - `skipped.unfinished`: jobs still queued or running when the check ran. They stay unmarked, and a later night checks them once they finish, up to `evidenceCheck.lookbackHours` (72) after the send. A count that stays high night after night means jobs are stuck in the queue: look in the Organon dashboard.

The evidence check can't see a fact tied to the wrong company when the quote and tickers are right. Always look at the articles in step 2 that the report doesn't flag, as well as the ones it does.

### Nightly checks

The evidence check doesn't count these, so run this query every morning. Pass the time the run started, and use `includeProvenance: true`, because `dcterms:created` lives in the history. A count other than 0 points to a row under Recurring causes in step 3. `regulates` points are the exception: they need a look at each quote, since some are right.

```sparql
PREFIX mp: <https://mediapulse.hyperjump.tech/ontology#>
PREFIX org: <http://www.w3.org/ns/org#>
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX xsd: <http://www.w3.org/2001/XMLSchema#>
SELECT ?check (COUNT(DISTINCT ?x) AS ?n) WHERE {
  {
    { SELECT ?label ?c WHERE {
        ?y rdfs:label ?label ; a ?k ; dcterms:created ?c .
        FILTER(STRSTARTS(STR(?k), STR(mp:)) && ?k NOT IN (mp:ArticlePoint, mp:DataSource, mp:Measurement))
        FILTER(?c >= "<run start>"^^xsd:dateTime)
      } GROUP BY ?label ?c HAVING (COUNT(DISTINCT ?y) >= 2) }
    ?x rdfs:label ?label ; dcterms:created ?c .
    BIND("same-name records" AS ?check)
  } UNION {
    ?x a mp:ArticlePoint ; dcterms:created ?c ; mp:statesRelation ?r ; mp:about ?a ; mp:relationObject ?a .
    FILTER(?c >= "<run start>"^^xsd:dateTime)
    BIND("self relations" AS ?check)
  } UNION {
    ?x a mp:ArticlePoint ; dcterms:created ?c ; mp:statesRelation ?r .
    FILTER(?c >= "<run start>"^^xsd:dateTime && STR(?r) = STR(mp:regulates))
    BIND("regulates points to judge" AS ?check)
  } UNION {
    ?x a org:Membership ; dcterms:created ?c ; org:role mp:RolePresidentDirector ; org:organization ?o .
    FILTER(?c >= "<run start>"^^xsd:dateTime)
    FILTER NOT EXISTS { ?o a ?k . FILTER(?k IN (mp:Company, mp:ListedCompany)) }
    BIND("President director outside a company" AS ?check)
  }
} GROUP BY ?check
```

`mp:statesRelation` holds an `xsd:anyURI` literal, not an IRI, so compare it with `STR()`, as above.

## 2. Look into an article

Find its Data source by canonical URL. The URL is typed `xsd:anyURI`, so compare with `STR`.

```sparql
PREFIX mp: <https://mediapulse.hyperjump.tech/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?source ?label WHERE {
  ?source a mp:DataSource ; mp:canonicalUrl ?url .
  OPTIONAL { ?source rdfs:label ?label }
  FILTER(STR(?url) = "<canonical url>")
}
```

List everything the article touched, through its versions in the history graph. Run it with `includeProvenance: true` and `includeInferred: false`.

```sparql
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX prov: <http://www.w3.org/ns/prov#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT DISTINCT ?thing ?label ?class WHERE {
  ?version dcterms:isVersionOf <source iri> .
  ?revision prov:wasDerivedFrom ?version ;
    prov:specializationOf ?thing .
  OPTIONAL { ?thing rdfs:label ?label }
  OPTIONAL { ?thing a ?class . FILTER(!STRSTARTS(STR(?class), STR(prov:))) }
}
```

Its points, the sentences it was read from, are found through `mp:inArticle`, never only through the history. The points converted from the old annotations on 2026-11-18 were written by hand, so they aren't in the article's history.

Run it with `includeInferred: true`. Since knowledge-ingestion 2.1.0 a point's tickers are derived from the article's `mp:placedFor`, so a query without inference shows none.

```sparql
PREFIX mp: <https://mediapulse.hyperjump.tech/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
SELECT ?point ?label ?about ?quote ?ticker WHERE {
  ?point a mp:ArticlePoint ; mp:inArticle <source iri> .
  OPTIONAL { ?point rdfs:label ?label }
  OPTIONAL { ?point mp:about ?about }
  OPTIONAL { ?point mp:quote ?quote }
  OPTIONAL { ?point mp:forTicker/mp:ticker ?ticker }
}
```

Points and figures belong to the article. Everything else is shared: companies, people, places, periods, events, corporate actions and regulations. For each shared item, check with `get_instance` (stated values only) which values the article added.

To see whether another article also touched a shared item, count the sources behind its revisions. Run it with `includeProvenance: true` and `includeInferred: false`.

```sparql
PREFIX dcterms: <http://purl.org/dc/terms/>
PREFIX prov: <http://www.w3.org/ns/prov#>
SELECT ?thing (COUNT(DISTINCT ?source) AS ?sources) (SAMPLE(?ref) AS ?referencedBy) WHERE {
  VALUES ?thing { <iri 1> <iri 2> }
  ?revision prov:specializationOf ?thing .
  OPTIONAL { ?revision prov:wasDerivedFrom ?version . ?version dcterms:isVersionOf ?source . }
  OPTIONAL { ?ref ?p ?thing . FILTER(!STRSTARTS(STR(?p), STR(prov:))) }
} GROUP BY ?thing
```

`get_provenance` on a busy company runs to tens of thousands of characters. Use the queries above instead.

## 3. Fix it

Name the cause first, then pick the fix. Get approval, apply it, and check with the queries from step 2.

| Cause                                                                        | Sign                                                                                                                             | Fix                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Wrong placement: the article is about another company with a similar name    | Figures in a currency the company doesn't report in, a foreign headquarters, an industry that doesn't match the ticker's profile | Delete the article's points, then the Data source. Then delete the shared items only this article created (one source, referenced only by each other), and clear the values it added to shared items that stay.                                                                                                                                                                                                                             |
| Wrong link: the article is right but a party is linked to the wrong instance | A real company's facts on a different company                                                                                    | Remove the wrong values with `update_instance`. If the right instance is missing, create it, or leave it for the next read.                                                                                                                                                                                                                                                                                                                 |
| Junk article: a price page, an outage report or a listing                    | Few or no points, quotes about something else                                                                                    | Delete the article's points, the Data source and the shared items only it created.                                                                                                                                                                                                                                                                                                                                                          |
| Paraphrased quote                                                            | `quotesNotInText`                                                                                                                | Nothing to fix by hand. Sending the article again replaces the points it owns. Record it for the eval.                                                                                                                                                                                                                                                                                                                                      |
| Missing ticker on a point                                                    | `pointsMissingTicker`                                                                                                            | Check the Data source's `mp:placedFor`. A ticker missing there has no listed company in the graph, and the run's `unknownTickers` names it: add the company or fix the ticker. A point read before knowledge-ingestion 2.1.0 has the ticker the model chose: set `mp:forTicker` with `update_instance`. Never add a ticker by hand to a point read since then, because the derived one would follow anyway.                                 |
| Point under an unplaced ticker                                               | `pointsUnderUnplacedTicker`                                                                                                      | Read the point's stated `mp:forTicker` with `get_instance`. Since knowledge-ingestion 2.1.0 a point's tickers are derived from the article's `mp:placedFor`, so a stated ticker comes from a point read before 2.1.0 or a hand edit: move it to the placed ticker, or remove it, with `update_instance`. If the extra ticker is derived, the Data source's `mp:placedFor` names a company the article wasn't placed for: remove that value. |
| Duplicate party                                                              | Two instances for one company                                                                                                    | Ask the user. Link them with `link_instances` and `relation: "sameAs"`: both stay and reasoning shares their facts. Undo with `unlink_instances`. To audit the whole graph, use the `knowledge-graph-duplicates` skill.                                                                                                                                                                                                                     |

Delete an article's points before its Data source. Deleting an instance removes every link to it, so once the Data source is gone, a point it doesn't own loses its `mp:inArticle` and can't be found that way. Deleting a Data source answers with `removedCount`, the article's own items that went with it. Shared items stay until you delete them one by one.

A deleted article stays recorded as sent in Mediapulse (`organon_article_send`), so it won't be sent again unless it's placed for a new ticker.

### Recurring causes

The morning reports keep finding these. Each row says how the cause shows, what confirms it, the fix, and what stops it coming back.

| Cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | How it shows                                                                                                                                                                                                             | Confirm with                                                                                                                                                                         | Fix                                                                                                                                                                                                                                                                  | Stops it                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Cut-off read**: the model's answer hit the output limit, so the job stopped partway and dropped what it hadn't written                                                                                                                                                                                                                                                                                                                                                                                     | `partialJobs`. Also `withoutPoints`, or a long article with only a few points. Figures with no point behind them (`figuresWithoutPoint`)                                                                                 | `get_ingestion_job` on the ingestion key: `usage.outputTokens` at the model's limit (16,000 so far), often mostly `reasoningTokens`, and a warning that the answer was cut off       | Keep what was stored and judge it as usual: it's usually right, just incomplete. The user can choose Read again for the job in the Organon dashboard, but that's another model call and it may be cut off again when reasoning took most of the output               | Concepts: shorter labels and fewer items per article. If that isn't enough, ask the user about a higher output limit for the project's Ingestion model in the Organon dashboard                                                                                                |
| **Link by another name**: the model named an existing item by a name ingestion doesn't compare. Ingestion matches by a key such as a ticker, the label or an alternative title, ignoring case, spaces and punctuation, within the same class or a narrower one. It never compares a legal name, so "Kementerian Ketenagakerjaan" made a second Kemnaker and "PT Bank Mandiri (Persero) Tbk." a second Bank Mandiri. A name in a sibling class, such as a Business group for a ministry, doesn't match either | A skipped item, or a job warning that nothing in the project has that name yet ("nothing with that name was found" before December 2026). A point with no `mp:about`. A new item with one source next to an existing one | `search_instances` with the name the model used: it matches alternative titles, and `matchedName` says which. The job's `skipped` and `warnings` (`get_ingestion_job`) show the name | Add the dropped link with `update_instance`, such as `mp:about` on the point. If a second item was made, link the two as `sameAs`, or delete the new one when it has one source and nothing references it                                                            | Concepts, through that class's label rule, such as regulators under the short name the news uses and companies without their legal form. For a party that keeps coming back under one other name, the user adds that name as an alternative title, which matching does compare |
| **Made-up subject on a figure**: the figure measures an item the model invented to hold it, such as an industry ("Sektor pengolahan"), a programme, an event, or a code-list term like `mp:PlaceRegion`                                                                                                                                                                                                                                                                                                      | A skipped figure or point that "wasn't an item". A new Organization, Product or Event with one source that only figures and points use                                                                                   | The figure's `mp:measures`, then the class and the source count of what it names (step 2's queries)                                                                                  | Point `mp:measures` at the real subject with `update_instance`: the company, or for a sector or the whole economy the country Place, with the sector in `mp:segment`. Then delete the invented item if nothing else uses it. When no subject fits, delete the figure | Concepts. Since Concepts 11, `mp:measures` says never to name an industry, a sector, a programme or an event. If it happens again, add the case as an example                                                                                                                  |
| **Namesake placement**: the ticker's code or name is also an acronym, a trade term or another company's name, so article analysis placed an article about something else, such as ADES Holding for ADES or digital out-of-home for DOOH                                                                                                                                                                                                                                                                      | `figuresInOtherCurrency`, a foreign headquarters, or points about a company or subject the ticker's profile doesn't describe                                                                                             | The article's title and content in the Mediapulse database, next to the listed company's stated values (`get_instance`)                                                              | As for a wrong placement above: delete the points, the Data source and the items only it created, and clear what it added to shared items                                                                                                                            | The ticker profile: the user adds the code or name to the listed company's ambiguous names, a curated field, so the keyword gate asks for more context. If placement still picks the namesake, an article analysis issue                                                       |
| **Description about the article**: a shared party's description says what this article reports instead of what the party is, such as "Retail partner for Samsung by MAP" on Maptech                                                                                                                                                                                                                                                                                                                          | Nothing in the evidence check. It shows when reading the shared items in step 2                                                                                                                                          | `get_instance` on the party with stated values, and step 2's source count to see which articles touched it                                                                           | Replace it with what the party is, or clear it when the article doesn't say, with `update_instance`. A listed company's description is curated, so leave that one to the user                                                                                        | Concepts. Concepts 9 asked for descriptions about the party, and Maptech still got one about the article, so add the case as an example if it happens again                                                                                                                    |
| **One name in several classes**: the model wrote one name as a record in every class a link could take, such as "Bahlil" as a Person, Company, Brand, Place and Product, and the article's title as an Event, Regulation and Period. Concepts 13 caused it: 70 groups and 175 records on the 1 Dec night                                                                                                                                                                                                     | The nightly checks' same-name records. Most of them have no references                                                                                                                                                   | The records with one label and one `dcterms:created`, with their references (step 2's source count query)                                                                            | Keep the record in the class that fits, or the older record for the same thing. Move every reference to it with `update_instance`, then delete the others once nothing references them                                                                               | Concepts: since Concepts 14, each thing is one record in one class and never an article title                                                                                                                                                                                  |
| **Filler relation**: a point's `mp:statesRelation` that its quote doesn't state, most often `regulates` for anything a state body says, sometimes the wrong way round, or a relation from a record to itself                                                                                                                                                                                                                                                                                                 | The nightly checks' self relations and `regulates` points. `listedCompanyValuesWithoutPoint` when the value also landed on a listed company                                                                              | The point's quote next to its `mp:about` and `mp:relationObject`                                                                                                                     | Clear both values on the point. When the quote states the reverse, such as OJK revoking a BPR's licence, switch to `regulatedBy` and keep the object                                                                                                                 | Concepts: since Concepts 14, states relation needs the quote to say it and never relates a record to itself                                                                                                                                                                    |
| **President director for any head**: a membership at a ministry, central bank, party or council gets `mp:RolePresidentDirector` because it heads the body                                                                                                                                                                                                                                                                                                                                                    | The nightly checks' President director outside a company                                                                                                                                                                 | The membership's organization and printed title                                                                                                                                      | Set the role that fits, such as Minister, Governor, Head of agency or Chair, or clear it for a deputy, a vice chair or a director general                                                                                                                            | Concepts: since Concepts 14, the role codes say who each role is for                                                                                                                                                                                                           |

## 4. Stop it happening again

Each fix should leave one of these behind, and the report to the user should say which:

- **An eval case** in `reports/knowledge-graph/eval/cases.json` (see step 5).
- **A Concepts change**, when the model keeps making the same mistake. Draft it with `save_concept_file` on the prod MCP. Publishing happens in the Organon dashboard, by the user.
- **A ticker profile change**, when a name collides, for example an ambiguous name, so article analysis asks for more context.
- **An article analysis issue**, when placement keeps picking the wrong company. Open it with the `create-github-issue` skill, and call it "the knowledge graph" in the text, never by product name.

## 5. Eval

The eval is done by the agent running this skill, not by a script that sends articles again. A re-read costs a model call, about $0.009 an article. Judging what the nightly runs already stored costs nothing on the graph side.

1. **Pick the tickers.** Only tickers with active subscribers count, the rule delivery uses:

   ```sql
   SELECT t.id, t.symbol, t.name, COUNT(DISTINCT ut.user_id) AS active_users
   FROM mediapulse.user_ticker ut
   JOIN mediapulse.mediapulse_user u ON u.id = ut.user_id
   JOIN mediapulse.ticker t ON t.id = ut.ticker_id
   WHERE ut.enabled AND u.enabled
   GROUP BY t.id, t.symbol, t.name
   ORDER BY t.symbol;
   ```

2. **Pick two sent articles per ticker** from `mediapulse.organon_article_send` whose `ticker_symbols` include the symbol. Take one with figures and one with relations or events, where the ticker has both. Prefer articles not used in an earlier pass.
3. **Read both sides.** The article: title, description and content of the placed row with a body (`data_source` joined through `data_source_ticker_section`, `section IS NOT NULL`). The graph: the step 2 queries, plus each point's about item, relation, other party and figure values.
4. **Judge every item** against the text:
   - `correct`
   - `wrong-company`: the fact is true, but of another party
   - `wrong-value`: an amount, unit, period or date doesn't match the text
   - `not-in-text`: nothing in the article supports it
   - `quote-paraphrased`
   - `ticker-missing`

   Then list the facts a careful reader would expect and the graph doesn't have, as `missed`.

5. **Record the case** in `reports/knowledge-graph/eval/cases.json`: canonical URL, tickers, the date it was judged, the Concepts version, each item's label and verdict, and the missed facts. Don't put IRIs in it. The `reports/` folder is local and git ignores it, because the cases keep real article URLs. Never commit it.
6. **Report** per ticker and overall: share of correct items, counts per verdict, and the worst cases with their fixes. Keep the summary in `reports/knowledge-graph/eval/README.md`, also local, so each pass can be compared with the last.

Run a pass after a Concepts publish, judging the next night's articles, and whenever the user asks. Fix wrong items only as in step 3, with approval.

Re-reading articles is worth the cost only to test a Concepts draft before it's published. Then send only the cases that failed through the `extract` tool, which reads without saving, with the same content header and `sourceClassIri` the agent sends. Since knowledge-ingestion 2.4.0 the header has the title, the publish date, the publisher and the snippet, and no "Placed for" line. Say what it will cost first.
