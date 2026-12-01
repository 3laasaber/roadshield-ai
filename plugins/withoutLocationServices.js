/**
 * expo-location's library manifest always declares two location foreground services. Builds
 * without Android background location (ANDROID_BACKGROUND_LOCATION unset, see app.config.ts) never
 * start them and block FOREGROUND_SERVICE_LOCATION, so they are removed from the merged manifest to
 * keep the Play foreground-service declaration out of scope.
 */
const { withAndroidManifest } = require('expo/config-plugins');

const SERVICES = [
  'expo.modules.location.services.LocationTaskService',
  'expo.modules.location.next.locationForegroundService.LocationForegroundService',
];

module.exports = function withoutLocationServices(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    const app = manifest.application[0];
    app.service = (app.service ?? []).filter((s) => !SERVICES.includes(s.$['android:name']));
    for (const name of SERVICES) app.service.push({ $: { 'android:name': name, 'tools:node': 'remove' } });
    return cfg;
  });
};
