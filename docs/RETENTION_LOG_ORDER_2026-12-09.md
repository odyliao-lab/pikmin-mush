# Retention log query ordering candidate

During the December 9 cleanup, production Worker logs reported D1 resource
overload in a ten-second window. Two administrator history cleanup attempts
returned 503; the failure counter remained zero and the prior successful
history receipt did not advance. Zero recorded failures therefore did not prove
that these attempts completed. Separate bounded mushroom cleanup did advance.

Local SQLite query-plan inspection found that log archival selected closed jobs
through `scan_logs_job_at_idx`, then sorted their combined backlog before taking
the requested age-ordered batch. An additive `(at,id)` index and an explicit
index selection remove that temporary sort. The age, closed-job, active-lease,
backup, owner-fence, row/byte and three-day retention checks are unchanged.

In a synthetic 20,000-log/two-closed-job fixture, a 250-row archive evaluated the
recovery JSON 1,002 times before the change and 750 times after it. Both runs
took approximately 12 ms locally. This is evidence of reduced query work, not
a D1 latency prediction or proof that this query caused every production error.
The regression checks the plan, exact archived keys, and preservation of recent
logs and logs belonging to an active job.

Migration 0036 only creates the log retention index. Prior migrations remain
unchanged. This candidate requires a reviewed release and live cleanup receipts
before claiming that history backlog or D1 overload has recovered. No production
deployment, lock override, retention-period change, notification replay, phone
operation, or scheduler change is included in this candidate.
