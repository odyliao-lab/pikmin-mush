# Outstanding notice PR integration

PRs #234, #244, #245 and #264 contain independent notice calibrations that
collide on historical sample-array numbers. Import their template descriptors
and exact frame, text and button samples under fresh identifiers, preserving
every existing main calibration. Do not overwrite either Libra danger-button
variant or the older danger text. Restrict the imported warning variants to
their observed screen heights; retain existing translation and ambiguity gates.

The regression manifest records sample counts and hashes for ten imported
variants. The classifier fixture suite exercises positive frames, missing
anchors, independently altered text halves, unsupported heights and shifted
controls. ARM64 and x86_64 artifacts are rebuilt from the same source; package
checks verify all source calibration groups in the checked-in ARM64 artifact.
Foreground, opt-in, backup, cooldown, bounded network retries and account/input
safety remain in the existing recovery layer.

This is repository consolidation, not device activation or fleet acceptance.
The source PRs retain their historical observations; no fresh production
dismissal or three-target acceptance is claimed for this combined package.
Existing scoped device packages are unchanged. Deploy only after the usual
identity, maintenance, backup, fresh-screen and per-device acceptance gates.

PR #256's dashboard candidate is deliberately excluded: its last live
pre-activation check failed and requires fresh device evidence. Virgo remains
retired and must not be reactivated for this work.
