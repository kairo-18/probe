// Speaks the protocol of the device worker without any Android tool. Used by android-driver-link.test.ts.
import { linkSync, writeFileSync } from 'node:fs';
import type { FromWorker, ToWorker } from '../src/android/driver/messages.ts';

const { FAKE_REPORT: reportFile = '', FAKE_CLEANUP: cleanup = 'clean' } = process.env;
const send = (message: FromWorker) => process.send?.(message);

process.on('message', (message: ToWorker) => {
  if (message === 'stop') return end();
  const { id, method } = message;
  if (method === 'open') {
    send({ reportFile });
    if (message.input.apk.endsWith('hangs.apk')) return;
    if (message.input.apk.endsWith('refused.apk')) return send({ id, error: 'This build is refused' });
    return send({ id, value: { packageName: 'dev.probe.fixture', digest: 'digest', signer: 'signer' } });
  }
  if (method === 'read') return send({ id, value: { nodes: [], jpegBase64: Buffer.from('jpeg').toString('base64') } });
  if (method === 'act') return send({ id, error: 'That control is disabled' });
  process.kill(process.pid, 'SIGKILL'); // `reset` stands for a crash
});

// A real watchdog outlives the worker. Here the report is there from the start and only read after the end.
writeFileSync(`${reportFile}.part`, JSON.stringify({ stopped: true, removed: cleanup === 'clean' }));
linkSync(`${reportFile}.part`, reportFile);

function end() {
  process.exit();
}
