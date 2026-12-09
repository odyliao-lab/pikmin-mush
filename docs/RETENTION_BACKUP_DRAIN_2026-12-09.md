# Expired recovery-copy backlog

The December 9 production inventory refreshed an initially stale backlog and
reported 340,921 expired recovery copies, within a cached total of at least
387,539 pending extended-history rows. These are expired copies, distinct from
the live mushroom, observation and archived-target backlogs. The cached totals
are not a transaction snapshot or a database-byte measurement.

The existing engine can create 3,000 recovery copies in a catch-up pass but only
collects 500 expired copies. That capacity mismatch allows expired copies to
accumulate even when archive transactions succeed. This is separate from the
observed D1 resource overload; removing it is not proof that every overload
cause is fixed.

The candidate gives expired copies priority in the existing 1,500/3,000-row
routine/catch-up budget. It issues repeated, owner-fenced deletes of at most
500 rows, stops issuing work at the existing eight-second deadline, and deducts
collected copies from the remaining archive budget. It does not raise the total
row budget. An in-flight D1 statement cannot be interrupted by that deadline.
Expired-copy inventory is refreshed after collection even if the deadline was
reached. Its count is capped at 10,001 and explicitly labelled a lower bound,
matching the existing event/target count contract instead of repeatedly
counting hundreds of thousands of rows.

Three-day live and backup retention, atomic backups, restore checks, active-work
guards, row/byte limits and schedules remain unchanged. Unexpired copies remain
protected. Tests cover per-statement and shared total limits, deadline behavior,
updated inventory, large-backlog lower bounds and unexpired-copy protection.
Production release and live backlog/receipt verification are still required.
