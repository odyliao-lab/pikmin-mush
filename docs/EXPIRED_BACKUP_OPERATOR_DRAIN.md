# Finite expired-recovery-copy drain

The operator-only `/api/controller/retention-backups/gc` GET/POST accepts the
existing dedicated maintenance credential, never controller or Agent tokens.
POST accepts only `{"action":"collect_expired_backups"}`. It preserves the
active-policy gate and uses the same history owner lock, rolling-deploy legacy
guard and five-minute failure backoff as ordinary history maintenance.

Each pass issues at most six owner-fenced 500-row deletes and stops issuing
deletes at the existing eight-second deadline. Only recovery copies expired by
the original three-day archive-age or expiry predicate qualify. It never reads
their JSON, archives live rows, changes TTLs, visits unrelated history tables,
forces a lock or claims that a full history-maintenance pass succeeded.

A dedicated maintenance-state receipt stores the last run, confirmed deletion
count, success/failure and whether eligible copies remain. Each successful
response includes a fresh `runAt`, `deleted` and `hasMore`. Two indexed existence
checks replace full-table inventory. While work remains, existing inventory
counts keep their original timestamps; a fresh zero is published atomically
with success and owner release only when no eligible copy remains.

Use the existing **Mushroom maintenance** workflow's manual dispatch:

- `action=expired-backups-drain`, `max_batches=5` for the initial measured pilot.
- After checking receipts and scan/upload health, use the same action with a
  finite cap of at most 150 batches. The runner is serial, starts with a
  two-second gap, slows to ten seconds for slow batches, and waits on busy
  owners without overriding them. It stops after forty minutes or its batch cap.
- The existing fifteen-minute schedules and normal action remain unchanged.
  No new scheduler, dispatcher, watchdog or Discord sender is created.

The runner rejects redirects, stale/duplicate/malformed receipts and enlarged
row budgets. Authentication denial, overload, incomplete responses and network
uncertainty stop the drain; they are not blindly retried. Reconcile the retained
GET receipt before resuming. A batch-cap stop reports `done=false`, never zero.

For transport diagnosis only, `action=diagnose-backup-transport` makes two
unauthenticated GETs from the same runner and emits only client label, HTTP
status and JSON media classification. This action never reads the maintenance
credential or performs deletion. An expected application 401 proves public
reachability, not maintenance authorization. Stop a denied authenticated path;
do not rotate credentials, loosen verification or infer deletion from a probe.

After `hasMore=false`, confirm a new successful ordinary history run and its
remaining table inventory. A capped cached count of 10,001 is a lower bound,
not proof that hundreds of thousands of rows were removed. Keep actual deletion
receipts separate from inventory estimates and database-byte measurements.

Tests exercise policy/ownership/legacy gates, partial failures, deadline and row
caps, shared-owner compatibility, exact zero, preserved fresh copies/live data,
strict HTTP authentication/action validation and finite runner stop conditions.
