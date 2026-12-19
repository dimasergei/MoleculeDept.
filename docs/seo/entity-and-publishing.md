# PURE Labs entity and publishing
Public business contact: support@getpurelabs.com · 647-792-9074. The public U.S. catalog uses USD; shipping fees are calculated by address at checkout and U.S. orders ship domestically. The Waterloo Region service is a separate Canadian page. Do not add an unverified legal name, dispatch ZIP, carrier promise, delivery estimate or official profile.
 
- Match the same name, domain, support details and research-only description on the existing Instagram, X and LinkedIn profiles listed in the business configuration. Only add a new profile to schema after its ownership is verified.
- Check Peptour, Trustpilot and Crunchbase for existing records before requesting a correction or claiming a profile. Use verified contact info and the official testing hub. Reddit accounts and GitHub repositories are not Organization profiles unless explicitly official.
- For research articles, keep existing publication and update dates accurate. Add a distinct visible last-reviewed date only after a real editorial review of the sources, claims and links; do not backfill invented reviews. Use primary definitions and descriptively link a relevant laboratory tool when it helps the reader.
- No profiles, outside listings or messages were created by this release.
 
## Local drafts
Run with an active Ollama model:
 
```sh
python3 generate_seo_pages.py /path/to/real-catalog.csv --model YOUR_INSTALLED_MODEL --limit 20
```
 
The sample CSV is illustrative, not a list of live catalog claims. Prices and sizes are semicolon-delimited in matching order. Drafts and checklist are written under `content/pending-review/` only. For a new run, archive or remove the previous checklist and drafts intentionally; the generator will not overwrite a prior review run.
