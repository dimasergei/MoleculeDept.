# Partner payout operations

The current program is at `/affiliates` (30% on a first order, 10% on later ones, `config/partner-program.json`). The policy below covers partners who joined before December 25, 2026.

## Policy

The direct PURE partner program pays 40% on the first qualifying order and 10%
on later qualifying orders. Commissions remain denominated in USD. Delivered
orders become eligible on the first day of the following month, UTC. The payout
schedule is monthly, with a US$100 minimum and smaller balances carried forward.

Partners choose bank transfer or native USDC on Polygon PoS in their Wallet.
The optional USDC method settles US$1 of commission with 1 USDC. PURE pays the
sending network fee separately; a recipient's exchange or cash-out fees are not
part of the commission payment. Selecting a payout method requires acceptance
of `partner-2026-12-v2` terms. Existing bank details remain usable for partners
who have not selected the optional crypto method.

## Owner workflow

1. Open Partner Operations while signed in as ADMIN. TEAM accounts cannot
   access payout information or actions.
2. Prepare a payout from a partner's eligible balance. Preparation reserves the
   relevant commissions and reversal offsets and copies the selected destination.
   For USDC, supply the business wallet address that will actually send it.
3. Review the amount and full destination, then lock the payout for transfer.
   Bank details shown for a payout are its encrypted snapshot, not the partner's
   subsequently edited Wallet details.
4. Send the reviewed amount using the external banking service or business
   wallet. The website does not hold signing keys or initiate the transfer.
5. For a bank payout, confirm the transfer completed and enter its reference.
   For a USDC payout, enter its transaction hash and request verification.
6. Confirm the payout shows Paid. If verification is pending or unavailable,
   retain the transaction reference and retry verification; do not send again.

Cancel a prepared or processing payout only when no funds have been sent and
no transfer is pending. Cancellation releases the reservation. A change to a
partner's Wallet applies to future payouts and does not redirect an existing
payout. If details are wrong before sending, cancel and prepare a fresh payout.

## Accounting and reconciliation

Payouts use an immutable allocation of commission rows and reversal offsets.
Newly eligible commissions do not increase an already prepared payout. Before
transfer, the lock step checks that the allocation is still valid. After the
owner sends the money, completion records the reserved amount even if a later
order reversal occurred; any already-sent reversed commission offsets future
earnings. Repeated completion requests return the same completed payout rather
than settling it twice.

Bank completion is an owner attestation plus an external reference. It is not
an independent bank confirmation. Bank-number validation does not establish
account ownership. All actual transfers require the owner's normal review in
the external bank or wallet.

## USDC verification

- Network: Polygon PoS, chain ID 137.
- Asset: Circle-issued native USDC, six decimal places. The supported contract
  is pinned in the verifier; bridged USDC.e and other networks are not accepted.
- Value: the reserved USD cents multiplied by 10,000 gives the exact USDC
  base-unit amount. Integer arithmetic avoids floating-point rounding.
- Evidence: a successful, finalized transaction containing the native USDC
  Transfer event with the reviewed sender, recipient and exact amount.
- Timing: the transfer must occur after the payout is locked for processing.
- Independent RPC endpoints must agree on the transaction evidence.
- The same chain, transaction and transfer event cannot settle another payout.

The checkout USDC verifier concerns customer payments to PURE. Partner payout
verification has a separate module and does not authorize, sign or broadcast
transactions.

## Configuration and access

The server uses the existing `POLYGON_USDC_RPC_URL` and
`POLYGON_USDC_SECONDARY_RPC_URL` settings for proof verification. Bank snapshots
use the existing `PARTNER_BANK_ENCRYPTION_KEY`. No wallet seed or private key is
required by this feature. Do not add one to the website configuration.

New payout tables have row-level security and are accessible only to the server
service role. Customer actions derive the partner ID from the verified session;
admin actions use the existing ADMIN authorization and CSRF protections. Full
bank snapshot reads require a stated payout purpose and create an audit entry.

## Release verification

The migration is
`supabase/migrations/20261202054000_partner_payout_batches_usdc.sql`.
Apply it before deploying the matching server and client code. The legacy
recorder must not settle commissions reserved by the new workflow.

The focused tests exercise wallet consent and address confirmation, admin
session integration, payout state transitions and reversals, replay protection,
bank snapshots, service-only database access, and rejected or incomplete crypto
proofs. Deployment validation must not create a real transfer or mark an actual
unpaid partner commission as paid.

Validation on December 2, 2026 included 44 passing payout and partner tests,
with 79 database assertions inside the SQL test, the full production build,
and the account, navigation and conversion DOM checks. The DDL-free smoke
fixture also passed against hosted QA using the actual service role and rolled
back its fabricated records. The USDC verifier successfully checked an existing
public finalized transfer through both configured production RPC endpoints;
that check performed no database writes and sent no funds.

The migration was generated with the Supabase CLI and its filename was reconciled
to production history version `20261202054000`. Identical SQL was tested in QA
under history version `20261202053702`. Production checks confirmed RLS on all
three new tables, no browser-role access to the tables or payout RPCs, preserved
partner/accounting row counts, and no additional security-advisor warnings.
