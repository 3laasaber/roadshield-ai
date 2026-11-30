/**
 * Release signing for Play uploads without committing secrets or editing android/ by hand.
 * Gradle reads, at build time only:
 *   RS_UPLOAD_STORE_FILE  absolute path to the upload keystore (kept outside the repo)
 *   RS_UPLOAD_STORE_PASSWORD, RS_UPLOAD_KEY_ALIAS, RS_UPLOAD_KEY_PASSWORD
 * If RS_UPLOAD_STORE_FILE is unset, release builds keep the template's debug signing (CI APKs).
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// roadshield-release-signing';

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let src = cfg.modResults.contents;
    if (src.includes(MARKER)) return cfg;
    src = src.replace(
      /signingConfigs\s*\{/,
      `signingConfigs {
        ${MARKER}
        if (System.getenv('RS_UPLOAD_STORE_FILE')) {
            release {
                storeFile file(System.getenv('RS_UPLOAD_STORE_FILE'))
                storePassword System.getenv('RS_UPLOAD_STORE_PASSWORD')
                keyAlias System.getenv('RS_UPLOAD_KEY_ALIAS')
                keyPassword System.getenv('RS_UPLOAD_KEY_PASSWORD')
            }
        }`,
    );
    src = src.replace(
      /(release\s*\{\s*\n(?:\s*\/\/[^\n]*\n)*\s*)signingConfig signingConfigs\.debug/,
      `$1signingConfig System.getenv('RS_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug`,
    );
    if (!src.includes("signingConfigs.release : signingConfigs.debug")) {
      throw new Error('withReleaseSigning: could not patch the release buildType');
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
