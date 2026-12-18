# Full-site crawl and release checks

The December 10, 2026 production baseline used the public custom domain at commit `f1a2710`. The preserved Semrush project reported site health of 97 on a 100-page sample. The figures here come from anonymous HTTP GET requests against the live storefront and a separate rendered browser pass.

| Production baseline measurement | Observed |
| --- | ---: |
| Sitemap canonicals returning 200, allowed in robots, with a self-canonical and one H1 | 289 / 289 |
| Distinct first-party HTTP URLs checked | 879 |
| Page, query, private-shell and canonical redirect probe URLs checked | 611 |
| First-party assets checked, including CSS dependencies, downloadable worksheets and feeds | 265 |
| Additional account/API paths withheld from recursive traversal | 50 |
| Broken first-party page or asset responses | 0 |
| Distinct page-to-internal-destination links | 16,545 |
| Distinct fragment destinations inventoried | 1,066 |
| Missing fragments in available HTML, orphan canonical pages, multiple-hop redirects | 0 |
| Internal destinations that redirect once | 3 |
| Canonical pages by homepage click depth 0 / 1 / 2 / 3 / 4 | 1 / 95 / 188 / 4 / 1 |
| Duplicate title / description / H1 / normalized main-content groups | 0 / 0 / 1 / 0 |
| Pages with JSON-LD / Article nodes with an invalid breadcrumb property | 289 / 150 |
| HTML / sitemap entries with localized equivalents | 8 / 0 |
| Main-text bytes / total decoded HTML bytes on shop | 8,031 / 119,966 (6.69%) |
| Original supplier report images linked as pages / distinct images | 48 / 24 |
| External destinations and assets checked / accessible / temporarily unverified / confirmed missing | 355 / 324 / 30 / 1 |
| Mobile Chromium pages rendered / stable after hydration | 289 / 286 |

The duplicate H1 belonged to the 3 mL and 10 mL reconstitution supplies. The three internal redirects originated on the partner and subscription landing pages. The one confirmed missing external URL was the encoded ChEBI accession on the oxidized NAD reference. Both HEAD and GET returned 404. EMBL-EBI identifies the oxidized molecule under [CHEBI:15846](https://www.ebi.ac.uk/chebi/CHEBI:15846).

Eight Canadian buying and Quebec shipping pages already linked four reciprocal English/French pairs. Every indexable page supplied a title, description and JSON-LD. JSON syntax passed on the dispatch guide, while the schema property attached to its Article had the wrong domain. The same defect appeared on 149 other canonical pages. The size-specific CJC-1295 DAC URL returned 200 with an HTTP noindex directive and the base product canonical. Account, checkout, cart and order tracking supplied noindex. The former cosmetics collection returned 404; `/llms.txt` returned 404.

The shop ratio divides the byte length of normalized UTF-8 main text by the decoded HTML size after excluding scripts, styles, navigation, templates and noscript. It measures markup efficiency and has no presumed ranking threshold. Duplicate content uses a normalized main-text fingerprint. Click depth follows actual links outward from the homepage. It excludes sitemap-only discovery. External host limits and automated-access refusals remain separate from confirmed 404/410 responses.

All 289 canonical documents also rendered in Chromium at mobile width without missing H1/main, visible broken images or horizontal overflow. Account and checkout were excluded from that sitemap pass and have separate transaction regression tests. The contact page and Volume Pricing changed headings after hydration. Memberships changed title and H1. Catalog filters, product quantity and variant controls, research filters and calculators were exercised.

## Verified release candidate

The clean release build at `7c617f7` and independent redesign verification each produced 313 routes, 290 indexable canonical pages and 160 research feed items. The loopback server read the built Vercel redirects, rewrites and conditional headers. Filtered catalog endpoints ran the candidate handler, public service configuration and reviews used allowlisted anonymous GETs, and cart estimates ran the candidate calculation against isolated checkout fixtures.

| Measurement | Baseline production | Verified candidate |
| --- | ---: | ---: |
| Canonicals returning 200 with one H1 and a self-canonical | 289 / 289 | 290 / 290 |
| First-party HTTP URLs / first-party assets | 879 / 265 | 1,128 / 516 |
| Broken public pages or assets / broken public fragments | 0 / 0 | 0 / 0 |
| Direct internal destinations with a redirect / multiple-hop redirects | 3 / 0 | 0 / 0 |
| Duplicate H1 groups / Articles with invalid breadcrumb properties | 1 / 150 | 0 / 0 |
| Orphans / maximum homepage click depth | 0 / 4 | 0 / 4 |
| Page-to-destination links / distinct fragment destinations inventoried | 16,545 / 1,066 | 16,608 / 1,076 |
| Documents with reciprocal language alternatives in HTML / XML | 8 / 0 | 8 / 8 |
| Report-image links / embedded supplier report sheets | 48 / 0 | 0 / 48 |
| Shop main text / HTML size, decoded UTF-8 bytes | 8,031 / 119,966 | 8,534 / 114,184 |
| Shop main words / main text-to-HTML ratio | 1,123 / 6.69% | 1,200 / 7.47% |
| External links and assets / confirmed missing | 355 / 1 | 358 / 0 |
| Machine-readable public index at `/llms.txt` | 404 | 200 |

The crawler checked 609 candidate page, variant, alias and anonymous private-shell URLs. It found no duplicate titles, descriptions or normalized main content. Click depth for the 290 canonicals was one homepage, 95 pages one click away, 190 two clicks away, three at depth three and one at depth four. Of 1,076 unique fragment targets, 1,075 were confirmed in public HTML. One pointed into the intentionally untraversed account route. Responsive image candidates and route-specific fingerprints increase the number of distinct asset URLs checked across the site. Route-level transfer metrics count the assets a visitor actually requests.

The external verifier reached 328 of 358 URLs. The remaining 30 were access-restricted, throttled, temporarily unavailable or could not be reached from the test network. The ChEBI replacement returned 200. All 24 distinct supplier report images appear as embedded documents on the archive and relevant product pages. The reference index includes the new molecular-weight calculator and each listed public page points to a published canonical.

At mobile width, choosing a 15 mg catalog variant led to the preselected 15 mg product view and the matching supplier report. Raw and rendered headings and titles agreed on the contact, membership, Volume Pricing and both reconstitution supply pages. Mobile Chromium completed an uninterrupted pass on all 290 canonicals with 5,413 observed responses and zero rendering, hydration or resource errors. Mobile WebKit passed all nine representative routes. In a separate simulated catalog-data outage, all 45 static product links remained available and quick-add controls stayed disabled until data could be loaded. Local CSS and JavaScript passed identity, gzip and Brotli negotiation, immutable caching and decoded content fingerprints in all six checks.

## Production verification

The public alias served merge commit `d513deb283ee10b2193733ffb697edecb3d0e1c5` on Vercel deployment `dpl_2VkRemtPH996H3tK4EWXRd69UcjG` during the December 10, 2026 release checks. The final live crawl used fresh anonymous network requests.

| Live custom-domain check | Result |
| --- | ---: |
| Canonicals with 200, self-canonical, unique normalized main content and checked JSON-LD | 290 / 290 |
| First-party HTTP URLs / page probes / first-party asset URLs | 1,129 / 609 / 517 |
| Broken internal links or assets / orphan canonicals / redirect chains | 0 / 0 / 0 |
| Embedded supplier sheet occurrences / report images linked as pages | 48 / 0 |
| HTML and XML documents with reciprocal language alternatives | 8 / 8 |
| External URLs checked / accessible / unverified / confirmed missing | 358 / 329 / 29 / 0 |
| Mobile Chromium pages passed / observed network responses | 290 / 5,140 |
| Representative iPhone WebKit pages passed | 9 / 9 |
| Shop main-text bytes / decoded HTML bytes / gzip transfer bytes | 8,534 / 114,184 / 13,584 |
| Shop main-text-to-HTML ratio | 7.47% |
| CSS and JS content-negotiation checks passed | 6 / 6 |

Both browsers retained the corrected titles and headings. Choosing a non-default size opened the matching report, and a separate browser simulation confirmed the catalog links still worked during a catalog-data download failure. All 290 Chromium pages kept valid JSON-LD after hydration. The public sitemap and candidate sitemap contained the same paths. The baseline shop transferred 15,578 bytes with gzip.

The live asset inventory included one additional first-party file, the production-only Trybe attribution script. It was referenced on the partner, subscription and Volume Pricing pages. Its decoded size was 3,251 bytes and its SHA-256 was `65293f4b0110332f45e023a886e4fe958fceb0186567c704a586dfd018946f36`. The marketing analytics script differed from the candidate only in the configured GA4 measurement ID. Its actual delivered SHA-256 was `6ed12c70eb7c71242f2920689087c26e8c0be9b3089e8d168a96a5cdc12b7165`. The two negotiated CSS and JS samples returned the requested identity, gzip and Brotli representations with immutable cache control, matching decoded fingerprints, and `Vary: Accept-Encoding`.

## Reproduce the checks

Install the repository dependencies and use Python 3.10+ with `lxml`, plus Python Playwright and a matching Chromium binary for the separate rendered check. The HTTP tool reads sitemaps, recursively follows public links, and probes the four anonymous private shells without submitting a form. It records each response’s MIME type, cache controls, content encoding, redirects, body size and transferred size. The external reference verifier probes HEAD and retries failures with a bounded GET. Use an output directory outside the checkout for crawl JSON.

```sh
python scripts/crawl-seo.py https://getpurelabs.com --report /tmp/pure-http.json --strict
python scripts/check-crawl-references.py /tmp/pure-http.json --report /tmp/pure-references.json
python scripts/crawl-rendered-storefront.py https://getpurelabs.com --report /tmp/pure-rendered.json
node scripts/check-asset-negotiation.cjs https://getpurelabs.com
```

For a local server pass its origin in place of the public domain. Keep the explicit production canonical origin for both crawlers. Run the CDN negotiation check against the deployed origin. If the runtime uses a system HTTPS proxy, Node 24 accepts `--use-env-proxy` before the script name. The check requests identity, gzip and Brotli for one fingerprinted CSS and one JavaScript resource. Baseline returned the requested representation in all six cases, equal decoded SHA-256 digests matching the filename, correct MIME types and immutable cache control. The public edge omitted Vary on those responses.

### Profile CSS and JavaScript from built releases

Run the offline profiler against one or two complete checkouts after `npm run build`. Each argument may also point directly to its `public-build` directory with the matching `redesign/release-manifest.json` in the checkout. The command reads the native or integrated page actually served for each indexable manifest entry.

```sh
node scripts/profile-public-assets.cjs . > /tmp/pure-asset-profile.json
node scripts/profile-public-assets.cjs /path/to/baseline/public-build /path/to/candidate/public-build > /tmp/pure-asset-comparison.json
```

The JSON array follows the input order. Each profile includes per-page and aggregate first-party tag counts, distinct cold requests per page, fingerprint counts and byte sizes. The median is calculated across indexable pages. URLs with different query strings count as separate requests. Gzip level 6 and Brotli quality 5 are local transfer-size estimates, verified by decoding each representation. The separate CDN negotiation check above measures actual edge responses. Inline code, third-party responses and resources fetched by running scripts are outside this file-size measurement.

### Public evidence discovery

`/llms.txt` lists factual, indexable site resources. It includes the supplier verification rubric only when its PDF is in the build. The U.S. delivery hub appears only if it is a released self-canonical page; the index does not infer any state coverage. Robots rules apply to public crawlers and keep transaction, order and administrative paths excluded; access control and noindex remain separate.

IndexNow ownership proof is optional and emitted only in a Vercel production build, without overwriting another artifact. The build does not send URL notifications to IndexNow or any search engine.
