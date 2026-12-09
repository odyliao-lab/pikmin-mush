# Pikmin Bloom 159.1 candidate

The identity-verified Gemini pilot obtained game 159.1 / 1796101194 through
Google Play. Both splits passed apksigner verification against publisher
certificate 944bda466eaf64be1c93896d5c8e9a454a07c8d8fcbc4adeeefb3545b335e979.

The three guarded ARM64 entrypoints are RegisterMapObject 0x60FCB38,
LocationController.Update 0x7C0BED0, and SetDeviceLocationOverrideForDebug
0x7C0CA30. The executable PT_LOAD delta is 0x4000. Each entrypoint compares
32 bytes. Consumed managed field offsets match the generated metadata dump.
Selection requires all three signatures and excludes the previous profiles.

Run module/tests/profile1591-test.py with the extracted libil2cpp.so, dump.cs,
and global-metadata.dat. The exact input hashes are asserted by that test.
NDK r27d builds the ARM64 Hunter and x86_64 NativeBridge loader. The website
accepts matching game/module 159.1 and rejects mixed 159.0/159.1 pairs.

Private APK inputs, root-only device backup proofs, and deployment transactions
are retained outside Git under the 2026-12-09 upgrade-1591 operation directory.
Three-target live fleet acceptance is pending. Aries was offline at preflight.
Leo and Virgo remain retired.
