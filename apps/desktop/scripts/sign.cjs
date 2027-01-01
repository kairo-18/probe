const { execFileSync } = require('node:child_process');
const path = require('node:path');

// electron-builder only discovers trusted identities. Replace its ad hoc signature before archiving.
module.exports = ({ appOutDir, packager }) => {
  const app = path.join(appOutDir, packager.appInfo.productFilename + '.app');
  const env = { ...process.env, HOME: process.env.PROBE_SIGN_HOME };
  execFileSync(
    'codesign',
    [
      '--force',
      '--deep',
      '--options',
      'runtime',
      '--preserve-metadata=entitlements',
      '--sign',
      process.env.PROBE_SIGN_ID,
      app,
    ],
    { env },
  );
  execFileSync('codesign', ['--verify', '--deep', '--strict', app]);
};
