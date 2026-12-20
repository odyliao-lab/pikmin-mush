# Pikmin Bloom 159.5 candidate

Targets publisher-signed Android game 159.5 / 1796726485. Inputs were extracted
from identity-verified Pisces. Both installed APK splits independently passed
apksigner verification against publisher certificate
`944bda466eaf64be1c93896d5c8e9a454a07c8d8fcbc4adeeefb3545b335e979`.

The exact ARM64 ELF/metadata hashes, 18 consumed fields, map/challenge enum cases,
MapManager and GmoManager methods are verified by `module/tests/profile1595-test.py`.
All three 32-byte mapped signatures are required: RegisterMapObject 0x60FCB8C,
LocationController.Update 0x7C0C014, SetDeviceLocationOverrideForDebug 0x7C0CB74.
Executable PT_LOAD delta is 0x4000; prior profiles remain supported and are
excluded for the new input. This does not change authentication or encryption.

NDK r27d builds both ARM64 Hunter and x86_64 NativeBridge loader. Original scoped
Agent/uploader/auth, per-device thermal and charging guards and Cancer's level-2
trial must be retained. Hunter replacement needs a scoped Android reboot.

Site source accepts matching 159.5 pairs and rejects 159.1/159.5 mismatches;
source tests are not evidence of production publication. No website publication
is included in this candidate record. Per-device installation and fresh three-target
native/object -> nonzero TSV -> upload acceptance -> ACK are recorded separately.
APK/account/credential/state inputs remain private outside Git.

## Build output SHA256

- `build/zygisk/arm64-v8a.so`: `e1a4f1f73542be39458ed0f4d0d4814d00e60ce86021ebfecf534249c0d679da`
- `build/zygisk/x86_64.so`: `7eb7f8af03fa12de1708e319d7a64372991ed4beccda6c081fe944911e358d24`
- `hunter-1595.zip`: `6ec26c9a015d9fde89ae6bf17c0ee5743487cd61f8b596d16e02b3e7ee0553b8`
