# Pisces Traditional Chinese speed notice calibration

The 159.5 game on the verified 1440×3120 Pisces display showed the public speed restriction dialog while its Agent continued receiving native objects and uploading data. Two fresh focused game frames matched each other, but the installed classifier returned `unknown` twice. Therefore successful uploads alone did not establish an unobstructed foreground.

Add only the observed notice variant (`p51`): 48 white-panel samples, 160 samples spanning both public warning lines, and 128 samples covering the explicit driver button and its outline. Match all three groups at one translation and the exact observed display height. Keep the existing thresholds, two-frame/focused-window checks, protection/pause guards, bounded recovery loop, retry limits and unknown-screen refusal. No account, password, consent, purchase or personal mood role is added.

The ARM64 classifier is rebuilt from the checked-in source; an x86_64 build is also checked, without deploying it to other members. Private screenshots and account scenery remain outside Git. Synthetic tests cover positive, truncated, missing-frame/text/button, altered-caption and wrong-height cases; private real frames additionally distinguish the new notice from map views and redacted warning/button text.

Deployment scope is the confirmed Pisces classifier only, following an on-device root-only verified operational snapshot and fresh controller guards. Preserve its scoped Agent, popup helper, uploader/auth, offsets, pending/ACK state, original TSV and full account archive. Updating the classifier requires no Agent or game restart: the existing guarded popup tick handles the next matched notice. A changed screen is not recovery acceptance; require three distinct new ordinary nonzero targets with native object, TSV, upload, protected server acceptance and ACK evidence, and continued original work.

No website deployment, merge, game/Hunter upgrade, new scheduler or Discord resend is included.
