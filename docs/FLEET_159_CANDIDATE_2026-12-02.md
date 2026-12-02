# Pikmin Bloom 159.0 scanner build

Taichung deployment target is game `159.0 / 1795997729` with Hunter
`159.0-r1-large-giant`. This record covers the reproducible build. Device
acceptance requires fresh scan and upload evidence on each device.

Gemini received the in-place Google Play update. Android apksigner verified
both installation splits against publisher certificate SHA-256
`944bda466eaf64be1c93896d5c8e9a454a07c8d8fcbc4adeeefb3545b335e979`.

| Input | Bytes | SHA-256 |
| --- | ---: | --- |
| base.apk | 100985064 | `988a2e13b0ecf91b7d7406685fd70123f42f9c3f25558c99654abcb3f53fda57` |
| split_config.arm64_v8a.apk | 90536085 | `6e989d3c4d4d32cfad7b666ee29142554742f285c949424b6d3e0164333f052e` |
| libil2cpp.so | 270963152 | `6fb7fc21dce450b3f273bc51bfc5ae2d79b5b257a349381a5bc31d3b319bae26` |
| global-metadata.dat | 33830052 | `aab3cb570481a5b347d9098c29917b2009812d5ca890ca792ba49b6c02993c67` |
| Il2CppDumper 6.7.46 dump.cs | 93511387 | `ee3cbc60c3409808661550fa9ea382f642992eecc46a1d55a110473debf69139` |

Guarded mapped addresses are `0x60FCB20` for object registration,
`0x7C0BEB8` for location Update, and `0x7C0CA18` for location override.
Executable PT_LOAD addresses are file offsets plus `0x4000`. Each guard
compares 32 bytes. The 18 consumed managed fields, seven map object cases,
33 challenge types, MapManager methods, and GmoManager.ClearCache were checked
against 158.1. The scanner retains large and giant rows and the existing
refresh and render-cap behavior. The MuMu loader runs the ARM64 game via
NativeBridge.

Run `python module/tests/profile159-test.py libil2cpp.so dump.cs global-metadata.dat`
against the above inputs, then build both ABIs with NDK r27d.

```powershell
powershell.exe -NoProfile -File .\module\build-dual-abi.ps1
powershell.exe -NoProfile -File .\module\package-module.ps1 -GameVersion 159.0 -GameVersionCode 1795997729 -ModuleRevision r1-large-giant
```

| Output | Bytes | SHA-256 |
| --- | ---: | --- |
| ARM64 Hunter | 290808 | `9786d5a4b24c96f37962deb3d5231f38fcb36c740c35945328f295c36022d5b0` |
| x86_64 loader | 278048 | `e368079db11087e5ad3d71677471728a618f9780646fc4ab5f1506361fd98837` |
| Magisk ZIP | 205921 | `14160dd36aa121c61cfd188be5aed2253e53296724b02ef0ed2d863b7eda1826` |

Production Sites v164 already contains the version compatibility logic from
[PR #251](https://github.com/odyliao-lab/pikmin-mush/pull/251). Its deployed
source `8130b989a7f7af0c212b718d7c94a82cda1fa623` has the same
`lib/metrics.ts` Git blob as the merged source.
