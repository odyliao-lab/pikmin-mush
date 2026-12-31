# Libra network Retry calibration

The 159.5 Traditional Chinese network-error dialog on Libra's 1440×3120 display
was rejected by the installed classifier. Four fresh game-foreground captures
agreed on its title, explanatory text, white panel and single Retry control.
The original network template missed five text pixels and two button pixels.

Add a separate exact-height variant. Keep all 64 panel, 192 text and 128 button
samples, their coordinates and the global color tolerance unchanged. Preserve
the original variant and all account, payment and unknown-dialog boundaries.
Private screenshots and operational records remain outside the repository.

After Retry, two further fresh captures matched the previously calibrated
1440×3120 travel-warning variant exactly in all three independent groups.
Include that variant under a separate ID so the ordinary follow-up control
can also be recognized. It uses 48 panel, 160 text and 128 button samples and
the same exact-height restriction. It does not infer any other phone layout.

The classifier emits only a role and calibrated control. Existing foreground,
protection, backup and opt-in checks remain responsible for input. Network retry
still permits at most three attempts per 30 minutes, at least 120 seconds apart.
No game, Hunter, Agent, uploader, authentication or controller changes apply.

Validation includes both ABI package checks, synthetic positive/negative and
translation cases, fresh private captures and altered-title/body/button cases.
Runtime deployment and three new nonzero scan/upload/acceptance/ACK proofs are
tracked separately in the private inspection report.

## Scoped Libra artifact

Libra's installed classifier hashes to
`b83cce278cd37298e1bbadb08ff649db2f1f1c1cbe2d025d0e95d98baa59d977`,
from commit `405bda8d5c694458856bd1b07e56cc32b3c13ee1`. It has local
calibrations that differ from current main. Do not install main's generic
classifier over it. `build-libra-popup-probe.py` checks that pinned artifact,
retains its complete source and adds only p53/p54 plus their height guards.
It generates the scoped phone and x86_64 artifacts from those exact inputs.

Run the builder with `--ndk <NDK-root> --work <private-build-directory>` in a
checkout containing the pinned base commit. Missing history or a mismatched
base fails the build. Keep the existing scoped recovery helper, uploader,
authentication, Agent and protection scripts unchanged on deployment.
