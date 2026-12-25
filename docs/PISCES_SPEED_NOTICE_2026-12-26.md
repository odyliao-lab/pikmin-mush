# Pisces speed notice calibration

Two fresh, identity-verified1440x3120 game frames showed the Traditional Chinese
speed notice with the explicit non-driver confirmation button. The deployed
classifier returned `unknown`; native scanning and the original formal recheck
continued, so the visible dialog alone is not evidence of a stalled batch.

The new `p51` variant requires64 public white-panel samples,224 samples across
both warning lines and their whitespace, and176 button-outline/label/whitespace
samples. It matches only1440x3120, with the existing common24px translation
bound. No OCR, account data, map pixels or private screenshot is committed.
Both original private frames match only this variant under an independent
all-template comparison. The ordinary foreground, pause/protection and paired
fresh-frame guards remain unchanged.

Synthetic tests require all three groups and reject either altered warning
line, a changed driver label, wrong height, truncated input and excessive
translation. The checked-in ARM64 classifier is rebuilt from the exact source;
the other ABI and game/Hunter/Agent/auth/uploader/thermal policy are unchanged.

Deployment requires a fresh verified device-local root-only backup covering
the original config/token, TSV, offset, ACK, pending state and queued uploads.
Preserve the one-full-archive retention policy and formal recheck coordination.
This source change does not itself authorize a tap or prove device recovery;
three distinct new nonzero native/TSV/upload/server/ACK chains and resumption
of the original work remain separate runtime acceptance gates.
