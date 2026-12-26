// eslint-disable-next-line import-js/no-extraneous-dependencies
import { app } from 'electron';
import { join } from 'node:path';

// Electron names the user data folder (settings, logs) after the app. Keep using the folder from before this fork was renamed, so existing settings are kept.
// This must be imported before anything that uses the folder (e.g. logger.ts, when it's loaded)
if (!app.commandLine.hasSwitch('user-data-dir')) {
  app.setPath('userData', join(app.getPath('appData'), 'LosslessCut'));
}
