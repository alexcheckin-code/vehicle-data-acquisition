# Vehicle Data Acquisition

A small TypeScript / Node.js engineering sample for CLASSIC.COM's Acquisition Team. It imports two different partner-feed formats, reconciles vehicle identity, retains separate sale listings, tracks changes, and enriches vehicle facts from NHTSA vPIC. This is an independent sample, not a CLASSIC.COM integration.

## Run

Node.js 22.16 or newer (native TypeScript stripping). No npm install, API key, database, or external package needed.

```sh
npm test
npm run demo
npm run live
```

`demo` regenerates `results/dataset.json` and `results/report.json` using synthetic auction CSV and dealer JSON snapshots plus a selected-field capture from an actual government API response. `live` repeats the scenario with fresh API calls; it writes distinct `*-live.json` results and any successful full API captures. It exits 1 if enrichment fails, without dropping imported listings. In the development environment, direct network access was blocked; the supplied live-attempt log records that failure. The external API was successfully retrieved separately through an authorized web fetch and replayed through the same enrichment validation code.

For your own files, import sequential snapshots into a persistent local state:

```sh
npm run ingest -- auction csv auction-a data/auction-initial.csv state.json
npm run ingest -- dealer json dealer-b data/dealer-initial.json state.json
npm run ingest -- auction csv auction-a data/auction-update.csv state.json
npm run ingest -- dealer json dealer-b data/dealer-update.json state.json --live
```

The first command deliberately exits 1 because the input contains a malformed VIN; valid records are committed and rejected rows reported. Use the same source ID for later snapshots of one source and a different source ID for each distinct feed. `--live` is optional. A failed enrichment leaves previous verified characteristics intact. Use a trusted, dedicated state path; the CLI uses an exclusive lock for each state path. After a crash, inspect the lock before removing it. Use a dedicated regular state file, not hardlinks/symlinks. Supply the upstream snapshot time with `--observed-at=2026-12-04T00:00:00Z`; otherwise arrival time is used. Older known timestamps are rejected, not inferred from file contents. Files and serialized state are limited to 64 MiB.

## Data model and decisions

- `vehicles`: identity by normalized full VIN for 1981+ models. Year/make/model conflicts are rejected rather than silently merged. Historical chassis IDs are accepted and scoped by source, make and year; they do not cause automatic cross-source merges.
- `listings`: identity by source + listing UID, not VIN. Different sales of the same car remain distinct. UID reuse for a different identity is rejected. Conflicting duplicate UIDs within a snapshot are rejected rather than ordered arbitrarily.
- `history`: initial observation and full before/after snapshots of changes. Identical input creates no extra event. Missing rows are not treated as a sale or withdrawal.
- Price fields distinguish asking, highest bid, realized sale, and an auction amount whose meaning is not established by its status. Dealer sold date/price is evidence of sale; absent sale evidence/status is treated as available in an inventory snapshot. Odometer units and unknown-mileage flag are retained; no conversion or exchange rate applied.
- `enrichment`: provenance, retrieval date, selected nonempty characteristics, live/captured distinction. Decode errors or disagreement with identity are recorded, not used to overwrite source records. Historical chassis IDs are not sent to vPIC.

Expected demonstration result: 2 vehicles, 4 listings, 6 history events. Replaying the first two feeds produces 3 unchanged valid rows and no added history. One intentionally malformed row is rejected on both appearances. The Honda receives 9 selected NHTSA characteristics; the historical Porsche example is skipped. The real API capture reports a 2003 Honda Accord, coupe, 240 hp, gasoline, engine J30A4.

## Sources and provenance

See `data/SOURCES.md` for the official specifications, template differences, origin of every dataset and licensing boundaries. No real auction or dealer listings were scraped or redistributed. All sale facts are fictional; the Honda VIN is a widely published sample used solely for API decoding. The vPIC extract is real government data, not invented listing data. No claim is made that the sample car is actually for sale.

## Verification and known limits

`evidence/` contains historical local author-test output (12 passing tests at the original revision), strict TypeScript check output, sequential persistent CLI execution and the failed direct live attempt. These are not an independent audit. `results/` contains actual local execution outputs. `evidence/original-SHA256SUMS` records the original package checksums, not this revised Git tree. The current commit identifies the revised sources.

This intentionally small demo does not implement production feed polling, FTP, partner authentication, paginated HTTP collection, scheduling, distributed writers, migrations, durable retry queues, automatic discovery of upstream snapshot timestamps, full partner schema validation (photos, descriptions, location), arbitrary title parsing, ISO currency membership validation, VIN checksum validation, fuzzy matching or global historical chassis identity resolution. CSV structural errors reject the file; invalid semantic records are isolated. Trusted local JSON state is assumed. Snapshot timestamps are supplied by the caller; an older timestamp is rejected. Equal timestamps still follow arrival order. Source IDs must be stable. The simple title fallback assumes a single-word make and should be replaced by a curated parser for production. Availability and dealer status inference should be agreed with each source. No production claims or internal CLASSIC.COM access.

Existing development reuse: the design follows general prior reconciliation patterns (stable IDs, provenance, idempotence, conservative merges and explicit audit history). No existing private source files were copied: the relevant SIS, Knowledge Library and Data Reconciliation implementation files could not be retrieved from the available repositories. This code is standalone, with no dependency on those services.

## Audit remediation

The audit branch adds stale-snapshot protection, a single-state writer lock, persisted-state validation, rejection of conflicting new identities and conservative enrichment replacement. New regression tests are included; consult the current CI run rather than treating old evidence as a new pass. No live API calls are required for the test suite. Source responsibilities are separated into domain types, parsing, normalization, reconciliation, storage validation and the NHTSA provider. The live provider uses bounded retry for transient failures, defers long rate-limit windows, and caps response bodies at 1 MiB. Requests stay sequential by design.

## Extended verification (2026-12-16)

The development dependency graph is locked by the checked-in npm-generated package-lock.json. CI uses npm ci. The manual Extended audit evidence workflow checks a single public NHTSA sample, dependency advisories and synthetic scale. The historical run [49792493826](https://github.com/alexcheckin-code/vehicle-data-acquisition/actions/runs/49792493826) executed the real vPIC endpoint and confirmed one enriched vehicle with no failures, and reported zero npm advisories. The benchmark verified 1,000, 10,000 and 25,000 synthetic listings sharing one VIN, including idempotent replay and JSON validation. Timings and raw results are in evidence/extended-audit-2026-12-16.json. These are bounded measurements from one runner, not production capacity, full security acceptance or a guarantee of future API availability. The local file store still has a 64 MiB limit; large or concurrent distributed workloads require a separate durable storage design.
