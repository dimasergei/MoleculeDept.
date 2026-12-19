# U.S. discovery rollout

Production audit baseline: b5cdf03b5324d1c4e1be566b2e5e4ae902d5637e.
 
| Area | Observed before change | Action |
| --- | --- | --- |
| Homepage | Indexable and self-canonical; HTML language generic English | Set HTML language to en-US; retain the existing canonical |
| Store and supplies categories | Indexable and self-canonical | Preserve the existing catalog canonicals |
| U.S. delivery hub | Self-canonical and in sitemap, but labelled en-CA | Tag en-US; retain Canadian Québec path labels |
| BPC-157, Tirzepatide, Retatrutide | Both US and Canada URLs 200 and listed; reciprocal en-US, en-CA, x-default | Preserve real counterparts and do not add a duplicate market homepage |
| Waterloo and Kitchener | 200, self-canonical and en-CA | Keep independent landing pages, not alternates for the U.S. homepage |
| COA, calculators and research documentation | Public samples are 200, self-canonical and listed in sitemap | Preserve those owners and keep checkout/account paths out |

## Search Console inspection
Inspect the root, /shop, /delivery, /local, /locations/ontario/kitchener, /coas, /research-documentation, /research-tools/molar-concentration and both /product/bpc-157 and /ca/product/bpc-157. In the live URL test check fetch, canonical, indexing directive, and initial HTML. Compare Google's chosen canonical once recrawled. Query-string regional preferences are not separate indexable documents.
