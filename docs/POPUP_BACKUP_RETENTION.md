# Operational popup backups

Popup recovery snapshots keep module/config/token, upload offset, original TSV,
pending state and ACK files on the same device, with root-only permissions.
They are live snapshots, not full Android or game-account recovery images.

A dedicated /data/adb/pikmin-popup-snapshots root keeps the latest successfully
verified operational snapshot. Existing full application/account recovery archives
in /data/adb/pikmin-recovery-snapshots are untouched. Completed old operational
snapshots are rotated only after the replacement has been extracted and its
manifest verified. Failed attempts remove their own incomplete snapshot and
preserve the previous one. Unsealed, unexpected or symbolic-link entries are
preserved for operator review.

The source payload and extracted verification tree are removed after validation
because snapshot.tar contains both the payload and its manifest. Five GiB remain
available beyond the backup peak estimate. Never clear live TSV, pending or ACK
state to make a backup succeed.

Existing legacy backups require a separate explicit identity/dependency audit and
verified replacement before removal. Updating this helper does not delete legacy
directories, change credentials, restart a device or modify a running Agent.
A scoped deployment must preserve the original uploader and protection functions.
