# Releasing Atlas

Atlas currently ships as a macOS 14+ Direct distribution. The Store scheme is a
non-blocking compatibility signal and is not a release channel.

1. Initialize pinned dependencies with `git submodule update --init --recursive`.
2. Run `./scripts/verify_tool_release.sh`; do not release unless the entire gate passes.
3. Install the Developer ID distribution certificate.
4. Run `./scripts/build_release.sh direct`. The script reruns the gate, then creates `build/Atlas-direct.xcarchive` and exports under `build/export-direct`.
5. Run `./scripts/notarize_release.sh build/export-direct/Atlas.app <notary-keychain-profile>` to create, submit, staple, and validate a DMG.
6. Publish the update package with a manifest containing `version`, HTTPS `package_url`, lowercase `sha256`, and an Ed25519 signature over `version + "\\n" + package_url + "\\n" + sha256`.

The release gate verifies the 61-tool manifest and generated catalog, the three
release-ready tools (Monitoring, Screenshot, and Transcription), bilingual
metadata, the bundled universal Whisper CLI, verified model resource handling,
the dedicated Settings window contracts, Swift/Objective-C compiler warnings as errors,
the absence of hard-coded Settings UI copy, and a clean-profile startup that
cannot install, enable, request permissions, or download resources.

Release credentials stay in the CI secret store. Never commit signing certificates, private Ed25519 keys, App Store Connect keys, or notary credentials.
