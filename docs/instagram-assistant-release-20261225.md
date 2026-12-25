# Release, 25 December 2026: the Instagram assistant, three reference guides, and the company name

Updated: 2026-12-25

## What went out

| Part | State |
| --- | --- |
| Candidate commit | `6aaaab75` on `main` |
| Database migration | `20261225190000_instagram_assistant.sql`, applied as `instagram_assistant` |
| Edge Function | `alta-instagram-webhook`, version 7, `verify_jwt=false` |
| Production deployment | `dpl_2gEuwQRtkZTT4oE5ChJ4joyf4N7L` |
| Production alias | `www.moleculedept.com` and the seven other aliases |
| Rollback target | `dpl_7oFPMsTAw3M7skhmysDt8PMXnB3z`, commit `6da09656` |

Released in the order the setup document requires: the migration, then the
Edge Function, then the site. The function writes a column the migration adds.

## The migration

Three new tables, all with row level security on and rights for the service
role only: `ap_marketing_dm_people` (one row for each person the assistant
talks with, with its stage, mode and link token), `ap_marketing_dm_events`
(what happened, for the funnel) and `ap_marketing_ig_comments` (public
comments that carry a start word). It also adds `context` to
`ap_marketing_ig_messages`, which records whether a message came from a story
reply, an ad or a start link.

Checked after it ran: all three tables exist, all three have row level
security on, and the column count matches the file.

## The webhook

Version 7 answers a wrong verify token with 403 and an unsigned POST with
"Invalid signature", so both its Meta secrets are in place. It now stores
public comments, where a message came from, and ignores a message the sender
took back.

## The company name and address

`XYZ Holdings LLC, 1209 Mountain Road Pl NE, Ste R, Albuquerque, NM 87110`
is written once in `config/brand.json` and read from there by the footer of
every page, the organization data for search engines and assistants
(`legalName` and a full `PostalAddress`), the terms, the checkout terms, the
privacy policy, the about page, the support page and `llms.txt`. Governing
law now names the State of New Mexico. Ownership of the site's content, the
limit on liability and the indemnity name the company, because a trade name
cannot hold rights or be indemnified.

Checked live afterwards: `/about`, `/terms-and-conditions`, `/privacy-policy`,
`/commercial-terms` and `/support` all carry it, the home page's organization
data carries `legalName` and the postal address, and `llms.txt` carries the
operator line.

## Three reference guides

`/reference/peptide-solubility`, `/reference/peptide-counterion` and
`/reference/research-use-only` are live and in the sitemap, which now lists 46
pages. IndexNow was told about the twelve pages dated today.

## Tests

Run on the candidate: the public store, business content, local presence,
marketing privacy, product SEO, storefront discovery, the research guides and
evidence suites, supplier COAs, admin experience and the affiliate autopilot
all pass, 136 assertions over eight suites, plus the 21 autopilot assertions
after the Instagram error change.

The whole suite has 210 failing assertions. They are the same 210 on `main`
without this work, checked by running the same 64 files against a clean
checkout of `main`: 209 identical names, and one file
(`tests/subscribe-and-save.test.cjs`) that reads
`public-build/subscribe-and-save.html`, a page of the earlier store that the
current build removes. They are not caused by this release and were not fixed
by it.

## The assistant is on, and Instagram has withdrawn the app's permission

The switch is on: `payload.outreach.autopilot` is `true` in
`ap_marketing_workspaces` (revision 4), and the Studio worker runs the
assistant every minute.

It cannot reach Instagram. The inbox sync is refused:

> Instagram did not accept the request (HTTP 400, code 200). Cannot call API
> for app 2526228261196996 on behalf of user 122106036027542743

Meta code 200 is a permission error, not an expired login: the stored token is
good until 15 January 2027 and the webhook subscription is still recorded. The
last message the sync stored is from 2 December 2026, so the permission has
been missing for about three weeks and nothing in the inbox has been current
since then.

The owner has to reconnect: open Marketing → Instagram assistant →
Connect again and authorize the Professional account again, after checking in the
Meta app that `instagram_business_basic` and `instagram_business_manage_messages`
are granted for it. Nothing is answered until that is done; the assistant
retries by itself and starts working the moment the sync succeeds.

Before this release every failure read "Instagram could not be reached." The
assistant now keeps Meta's status, code and message, which is how the cause
above was found.

## Not covered by this release

- No real conversation has been answered end to end: nobody has written to the
  account within the last 24 hours, and the sync is refused.
- The owner's own test chat ("Try it yourself") and "Check connection" need an
  admin sign-in.
- Comments as a start word stay off. They need `instagram_manage_comments` and
  the `comments` webhook field in the Meta app.
- A follow-up after 24 hours is a draft. Instagram does not allow a message
  outside that window, so the owner sends it from the app.
