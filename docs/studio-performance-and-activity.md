# Studio performance and activity

This change focuses on the execution engine, live feedback, and the installed iPhone shell. It keeps the existing model preferences, budgets, business instructions, and integration permissions.

## Execution and recovery

Device results remain durable before acknowledgement. A successful result receipt also registers a Vercel `waitUntil` continuation. The continuation re-reads the matching job and pending run, then claims the ordinary atomic worker lease. Duplicate receipts, competing workers, and cancellation therefore use the existing execution fences. The minute scheduler remains a recovery path when immediate continuation cannot start.

The continuation starts only after request-lifetime retention is registered. It does not hold the device's HTTP acknowledgement open for the next model turn. Its execution slice is 190 seconds, within the existing 300-second function limit. Those values are execution windows, not limits on the overall task.

Context preparation, model selection, and model/tool execution publish progress. Quiet operations publish an update about every 15 seconds; an active stream sends keepalive comments every 10 seconds. A disconnected browser recovers from saved events without submitting the task again. Ordinary temporary setup failures can return to the durable queue, while partial answers and uncertain external effects retain their existing reconciliation behavior.

Provider-scoped requests fetch only the selected provider's model catalogue. A catalogue can be reused for 60 seconds within the current execution slice. Each recorded model result includes setup, catalogue, first-token, and total model timing where available.

### Interrupted replies and actions

- A reply that breaks off is asked for again at most twice in the same step, from the same model. Each attempt is a separate saved step. A paid attempt whose cost was not reported is counted at its full reservation, and a retry is only made when that reservation is at most $0.50. Studio never changes provider or moves from free to paid to recover.
- An answer that reached its length limit, or was cut off after a useful amount of text, continues from its last words and is saved as one message.
- Short provider rate limits (up to 20 seconds) are waited out in place.
- A tool name or argument that cannot be used is returned to the model with the reason. Nothing is sent. Repeated unusable or identical requests pause the task as `MODEL_STALLED`.
- An action whose outcome is unknown is never repeated by Studio. The task pauses, no background worker may resume it, and Continue tells the model to inspect the current state first.
- Work returned to the queue at the end of an execution window continues at once while its owner has the conversation open. Otherwise the minute scheduler continues it.
- An instruction typed on a paused task is saved and continues that task. If a worker died during a step, that task cannot be leased again; Continue closes it and carries on in a new task in the same conversation.
- Older tool results in long conversations are shortened in the copy sent to the model. Saved messages are not changed. The start of each request stays identical so the provider can reuse its cached prompt.

## Database conflict responses

Production cancellation testing exposed a separate cause of long stalls: deterministic stale-version and revoked-lease checks raised SQLSTATE `40001`. The deployed PostgREST 14 service treats that code as a transaction serialization failure and can retry the same rejected request indefinitely. The run could already be cancelled while a rejected checkpoint kept a server request occupied and consumed database connections.

The corrective migrations change only the explicitly raised application conflicts in reviewed Studio and core-operation functions to `PT409`. Function bodies, authorization, leases, version checks, ownership, execution grants, and search paths otherwise stay intact. JavaScript handlers accept both the new code and the old code during rollout. Genuine serialization errors raised by PostgreSQL retain their original behavior.

This follows [Supabase's documented remedy for infinite RPC retries](https://supabase.com/kb/troubleshooting/high-cpu-and-infinite-transaction-retries-when-using-custom-error-codes-in-rpc-functions-77326b). Existing loops need separate cleanup: match the repeatedly failing backend to its logged process ID, session start, application, and operation before terminating that failed request. Do not restart the database or terminate unrelated business work merely to clear a Studio request.

The November 30 production check reproduced the original fault: two rejected checkpoints each waited about 125 seconds before HTTP 504, and the server request reached its 300-second timeout. After correcting the 19 Studio functions and clearing nine confirmed Studio retry loops, a fresh cancellation test returned HTTP 200 from the worker. The rejected checkpoint/finish calls returned HTTP 409 in 10–32 ms, the cancelled run retained one partial answer, and its event sequence did not advance after Stop. These are observations from that synthetic production check, not a latency guarantee for every model or task.

## Activity interface

The conversation shows the current phase and the latest three factual updates. Tool summaries come from actual tool events and recognized result contracts. Supabase, Vercel, GitHub, Gmail, Stripe, and other supported services use the existing local service icons. Thinking retains its shimmer and reduced-motion alternative.

Progress does not expose private model reasoning. It describes observable work: preparing context, reading records, waiting for a tool, receiving a result, or writing the response. Repeated quiet-operation updates replace their prior entry. Completed tool receipts remain expandable.

An offline computer is identified in the active status. Normal device waits resume automatically and do not display Continue. The device's old waiting update is removed when its matching receipt arrives. Genuine provider or approval decisions keep their existing explicit controls.

The normal composer accepts steering during a run. Stop is available during preflight and execution, and the interface keeps partial output. Streaming text no longer forces an activity/composer rebuild for every token; expanded details and input focus remain stable.

## iPhone and authentication

The web screens coalesce simultaneous authentication refreshes and fence stale responses across account changes. Home keeps its last successful overview during temporary connection errors, reuses a fresh overview for 15 seconds, and always fetches on explicit Refresh. Read deadlines release stalled loading controls and permit a retry; they do not limit Studio task duration.

Native version **1.0.2 (build 3)** paints a dark canvas before remote styles arrive, retains dark native and overscroll backgrounds, and avoids duplicate initial navigation and authentication work. Tabs retain their web views. Foreground lifecycle events share one session check and backgrounding suppresses late activation.

The native page fills its available container and keeps its loading state until visible document content is ready. A navigation that fails to become usable presents a recoverable retry state. These checks apply to page navigation, not to the duration of an active Studio task. The signed-out page hides the otherwise empty navigation tab bar.

Hosted JavaScript and CSS arrive with the website deployment. Swift changes require an Xcode rebuild and installation over the existing app using the same team and bundle identifier. See [the iPhone installation and update instructions](../ios/README.md).

## Regression coverage and release checks

The tests exercise the real stored run/step/receipt lifecycle in a disposable PostgreSQL-compatible database, with synthetic model and device edges. They cover receipt-to-model continuation without a frontend or cron tick, duplicate acknowledgements, cancellation before a background claim, retention failure, serialized progress writes, noncooperative operations, provider scope, stale streams, normal-composer steering, and offline-device presentation.

Authentication/mobile tests execute the shipping client code and the JavaScript embedded in the Swift document-start script. The mobile rendering runner also executes that actual injection script, including a saved light-theme preference, and fails on page errors, horizontal overflow, or a light native canvas.

Release verification runs the full production build, repository Node tests, account/storefront DOM checks, GitHub database workflows, unsigned iPhone/Simulator compilation, and the native Simulator launch check. The anonymous native check requires visible, usable login controls and an attached, visible web view; it retains a screenshot for review. Its opt-in Debug diagnostics contain only fixed lifecycle metadata and geometry, never form values or account content. Live production model/worker checks are separate from those isolated regressions. Physical iPhone signing, login, and device availability must be observed on the actual device; a successful source ZIP or Simulator build does not prove the installed phone version.
