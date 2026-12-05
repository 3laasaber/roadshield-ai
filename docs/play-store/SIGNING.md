# Android signing — RoadShield AI

RoadShield uses **Play App Signing**: Google holds the app signing key; we sign uploads with an
**upload key**. A lost upload key can be reset through Play Console (Setup → App signing →
Request upload key reset) using `upload_certificate.pem` from a new key, so loss is recoverable,
but leakage lets someone upload builds in your name until it is reset.

## Where the credentials live (never in git)
| File | Purpose | Permissions |
|---|---|---|
| `~/.roadshield-signing/upload-keystore.jks` | PKCS12 upload keystore, alias `roadshield-upload`, RSA 4096, valid to 2054 | 600 |
| `~/.roadshield-signing/signing.env` | store/key password + alias as env vars for Gradle | 600 |
| `~/.roadshield-signing/upload_certificate.pem` | public upload certificate (safe to share with Google) | 644 |

Upload certificate SHA-256 fingerprint:
`25:EB:0E:65:CF:0E:6D:80:82:9B:CF:65:9E:1B:8B:F5:39:F8:82:B0:13:72:A6:22:EA:31:D4:EA:9B:9D:36:A0`

The repo's `.gitignore` already excludes `*.jks`, `*.key`, `*.p12`; nothing under `~/.roadshield-signing` is inside the repo.

## Backup (owner: do this once, now)
1. Make an encrypted archive with a passphrase **you** choose (it is asked interactively, never stored):
   `tar -C ~ -cz .roadshield-signing | gpg --symmetric --cipher-algo AES256 -o ~/roadshield-signing-backup.tar.gz.gpg`
2. Copy `roadshield-signing-backup.tar.gz.gpg` to two places off this computer (e.g. a password manager
   attachment and an encrypted USB drive). Store the passphrase in your password manager.
3. Test the restore once: `gpg -d ~/roadshield-signing-backup.tar.gz.gpg | tar -tz`
4. Delete the local copy of the `.gpg` file if it is not on an encrypted disk.

## Building a signed bundle
```bash
. ~/.local/opt/android-env.sh          # JDK 17, Node 22, Android SDK
. ~/.roadshield-signing/signing.env    # signing secrets for this shell only
CI=1 npx expo prebuild -p android --clean --no-install
cd android && ./gradlew bundleRelease
```
`plugins/withReleaseSigning.js` makes Gradle read the `RS_UPLOAD_*` variables; without them release
builds fall back to debug signing (CI APKs) and must not be uploaded to Play.

Bump `android.versionCode` in `app.config.ts` for every upload (Play rejects a reused code).
