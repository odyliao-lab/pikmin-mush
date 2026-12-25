# Schema readiness across Worker requests

Production task, control and ACK requests encountered intermittent HTTP 500s.
One control failure reported a promise whose originating request had ended;
the matching generated stack maps to `authorizeFleetAgent` awaiting
`ensureSchema`. Other failures explicitly reported D1's ten-second resource
overload. These are separate observations; removing the shared-promise failure
does not establish that the overload or every HTTP 500 is fixed.

`ensureSchema` now caches completed readiness as a boolean. Concurrent cold
requests perform independent schema probes and idempotent initialization rather
than awaiting another request's pending D1 promise. Failed probes or migrations
remain retryable; a failed concurrent request cannot invalidate another
request's completed readiness. Authentication, schema contents, retention,
dispatch ownership, lease and ACK rules are unchanged.

The concurrent-request regression fails against the previous in-flight-promise
gate and passes with completed-only caching. Additional tests cover reuse after
success, transient probe failure, interrupted initialization and copy-audit
migration failure. They run without production credentials or database access.

This change is a reviewed source candidate. Production recovery must be checked
after a separately authorized merge/publication using real task/control/ACK
progress, new nonzero scan/upload/acceptance chains and production error logs.
Do not restart devices, replay active batches or resend reports to test it.
