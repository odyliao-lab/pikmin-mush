# Read-only job retention diagnostics

`GET /api/admin/retention/diagnostics?after=0` uses the existing signed-in
administrator check only. Controller credentials do not authorize it. Responses
are private/no-store, contain no row payloads, and do not enable cross-origin
reads. There is no write method, schema migration, refresh, arbitrary SQL/table
selection, or change to retention. Errors return a generic 503.

Each call examines at most five jobs in ascending primary-key order after a
validated numeric cursor. A sixth ID is read only to determine `hasMore`.
Eligibility is evaluated only after this bounded candidate selection. Use the
returned `nextCursor` for the next page. There is no automatic pagination.
`scope: job_id_page`, `snapshot: false`, `truncated`, and `stopReason` explicitly
identify scope and incomplete results. A page is not the full pending backlog.
Concurrent changes mean pages must not be treated as a transaction snapshot.

Categories distinguish retention window, nonterminal state, latest job and child
references. Eligible jobs are measured inside D1; no plan, config, location,
message, recovery JSON, or list of row IDs is returned. The cursor is a numeric
continuation token only. `oversize_raw_lower_bound` proves the recovery record is
too large using the sum of raw TEXT byte lengths, without constructing its JSON.
A smaller lower bound does not prove the row fits: remaining rows use the exact
same JSON field representation as the current archive schema, with a 500000-byte
per-row raw-input guard. Before JSON construction, the sum of raw text bytes
multiplied by six plus a conservative 4096-byte fixed-schema overhead must fit
within the remaining 2 MiB JSON work budget. The same raw-byte bound is rechecked
inside SQL to guard concurrent growth. This upper bound is reserved after each
measurement. Conservative budget rejections remain explicitly unclassified.
`oversize_backup_json` and `within_backup_row_limit` use exact JSON lengths.
Unmeasured rows are explicitly unclassified. Schema drift fails closed until the
fixed column allowlist is reviewed against the recovery format. Every column is
checked with SQLite typeof, including again inside the JSON CASE guard; unexpected
TEXT/BLOB in numeric columns (or non-TEXT in text columns) is unclassified_type
and cannot bypass the size budget.

The two-second budget stops issuing new work; it cannot interrupt a running D1
statement. Five-row primary-key selection bounds row count, and SQL CASE guards
bound worst-case JSON construction even if a row changes between queries. Measuring raw
TEXT byte lengths still incurs database I/O, potentially for a large row.
Do not repeatedly poll or exhaustively paginate during overload. These limits
are per request, not global rate limiting. This diagnostic does not establish
that any particular production job is oversized until its page is observed.

All 500 KB row / 2 MiB archive batch / atomic backup / lease / retention period
protections are unchanged. A fit classification does not authorize deletion.

The administrator's **封存並移除舊掃描工作** section on `/admin/retention`
can process selected eligible jobs independently of the routine batch. The
preview is limited to 100 jobs and shows only IDs, dates, and terminal states.
Each confirmed job gets its own transaction and is checked again for its
retention deadline, live references, current contents, and an active
maintenance lease. Inputs larger than 900,000 raw TEXT bytes or 1,500,000
serialized bytes remain live for separate handling.

The transaction keeps a recovery manifest with the exact UTF-8 byte count
and SHA-256, plus the ordered payload segments. It checks the stored manifest
and each segment against the snapshot before removing the live job. All parts
expire three days after archiving, including archives made under the earlier
seven-day policy. Use the existing operator library
`restoreRetentionBackup(db, 'scan_jobs', jobId)` before expiry to reconstruct
and validate the snapshot. The helper supports legacy backups and does not
overwrite an existing job. The job preview reflects removals immediately,
while the dashboard's cached totals refresh during normal maintenance.

The three-day policy applies to historical events, eligible finished jobs
and targets, audit records, mushroom snapshots and observations, unreferenced
mushroom identities, and the recovery archive. A challenge still in an
observation or matching a live mushroom, and a location still in use, remain
until their references are gone. Agent enrollment, configuration, unfinished
work, and upload receipts are exempt. A receipt may still be needed to
acknowledge a retry or reject an overlapping upload from an offline agent.
Large orphan counts are capped during each maintenance pass and displayed as
lower bounds. Existing scheduled and administrator cleanup operations apply
these rules in bounded batches.
