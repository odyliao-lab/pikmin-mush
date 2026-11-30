# 158.1 scanner candidate — 2026-11-30

Scope: Taichung Aries, Cancer, Leo, Libra, Gemini, Taurus and Virgo.
Game `158.1 / 1795053102`, Hunter `158.1-r1-large-giant`.
Device rollout and fresh scan acceptance are separate from this build record.

The ARM64 base and split were read from Gemini's Google Play installation.
Taurus independently had the same installed APK hashes. Android apksigner
verified both APKs against the retained publisher certificate SHA-256
`944bda466eaf64be1c93896d5c8e9a454a07c8d8fcbc4adeeefb3545b335e979`.

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| base.apk | 100792552 | `3c71ef49c664cd331f7a4057816a883f4074080b046e6e433fb11d547f59e3d3` |
| split_config.arm64_v8a.apk | 90441877 | `86ad59ca8627bc9c3c64193a7ef52aa6251f86b2655e692640a658edb1baeb14` |
| libil2cpp.so | 270597504 | `5b33562af4c4f1797076268186356f9a331fe50b20e29938bff215caf34cbddf` |
| global-metadata.dat | 33771840 | `2de78f3584018ab341dd6b85281453d5b765a66558448ef43f4e0494afd00949` |
| dump.cs | 93383591 | `cb97504545606e96e30fcdce29c74b31086d1a5eb49571ced86e0ffb201e9e3c` |

Il2CppDumper 6.7.46 emitted the metadata-v31 managed dump; the optional later
generators exceeded the initial command's 180-second bound. The dump's exact
consumed contracts are independently tested against the ELF and source.
Executable PT_LOAD mapped RVAs differ from file offsets by `0x4000`.
Entrypoints are `0x60A0FF8` (map registration), `0x7B971E8` (location Update)
and `0x7B979AC` (location override), each guarded by 32 exact bytes.
MapManager registration/recalculate signatures, all consumed mushroom proto
fields, 33 challenge-type values and seven map-object oneof values remain
compatible. No category/schema migration was indicated by these inputs.

`profile1581-test.py` checks exact hashes, executable mappings, managed
arguments/fields, old-profile rejection and fail-closed selection. The retained
157 exact-input test also passed. NDK r27d ARM64 and x86_64 Release builds and
the standard Magisk packaging script passed. MuMu runs the ARM64 game through
NativeBridge; this does not establish native x86 game support.

| Output | SHA-256 |
| --- | --- |
| ARM64 payload | `97a912c49c2dc9956e5f3c84c75de279094040cad36f66f8564d37549347ab9f` |
| x86_64 loader | `6fd6cc9d016ec4c09e11ad6f9a7b3250a5a436f29da6f474406b88fc976c795c` |
| Hunter ZIP | `82e60c73e009e9c2d6a2794a8b4764375edb8937cd3c388e540075ed3095b139` |

The website adds only the verified 158.1 matching pair. 158.0, unknown future
versions and mixed module/game pairs stay rejected; older supported pairs
remain accepted. Installed scoped Agent scripts, accounts, credentials,
pending uploads, offsets, render and power settings must be preserved.
Each device needs a verified root-only backup, uploaded/no-pending stop
boundary, synced staging, single-device reboot, actual loaded-payload check
and at least three new nonzero formal targets with accepted upload and ACK.
