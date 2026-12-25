# Public search and referral measurement

## Molecule Dept. store (current)

`scripts/lab-store/client/measure.js` loads Google Analytics on the public pages with the stream id in `config/measurement.json`. An empty id removes the tag and its wording in the privacy policy together.

- It follows the same choice as the rest of visit measurement: on unless the visitor turns it off on /privacy-choices or the browser sends Global Privacy Control or Do Not Track. Turning it off deletes the `_ga` cookies.
- Consent mode denies analytics storage in the European Economic Area, the United Kingdom, Switzerland and Quebec, so no cookies are set there. Those visits are largely missing from the reports.
- Google receives the page address with campaign tags only. Lot searches are removed. Advertising features are off.
- Events: `add_to_cart`, `view_cart`, `lab_application_start` and `generate_lead`. Account and payment pages carry no tag, so Google Analytics shows no revenue.

The sections below describe the earlier PURE storefront.

The public GA4 loader keeps a consented page view on a canonical public path. Account, checkout, order, payment and invoice routes remain excluded. The Merchant Center data layer is separate.

## Source attribution

Recognised search engines, AI assistants, social services and the two maintained directories are represented only by an allowlisted public service domain. Referrer paths, queries, conversation identifiers, credentials and unrecognised origins are discarded. Fixed recognised utm_source and utm_medium values can identify a channel; campaign names, content, terms and click identifiers remain excluded. Paid medium tags are not relabelled as organic.

The privacy policy describes the scope. The versioned pure-ga4-analytics-cookies-v2 preference requires a fresh opt-in for this measurement; the prior choice does not silently opt anyone into a newly collected source field. Global Privacy Control and Do Not Track still disable the integration.

## Operational evidence

On December 9, 2026 the existing PURE Website GA4 stream was linked to the verified https://getpurelabs.com/ Search Console property. The Queries report returned data and the Marketing performance Reports snapshot was configured. An ordinary /about page row was received in Realtime before the attribution change; the test browser preference was restored afterward. Source attribution is verified separately by regression tests and published-loader inspection; no synthetic order or lead is used.

The observed November 11–December 8 Queries table contains 48 visible queries, 1 click and 87 impressions, all countries/devices. These query-table metrics are not a Canada-only site-total report and cannot establish a post-release improvement. Realtime test observations are not customer acquisitions.

## Reference documentation

- GA4 configuration, including page_referrer and campaign fields: https://developers.google.com/analytics/devguides/collection/ga4/reference/config
- GA4 traffic sources: https://support.google.com/analytics/answer/11242841
- GA4 default channels, including AI Assistant: https://support.google.com/analytics/answer/9756891
- Search Console integration: https://support.google.com/analytics/answer/10737381

Use the connected tools and actual reports for current observations. Do not read a revenue card as actual business sales when no purchase events are collected.
