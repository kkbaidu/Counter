// Starts the API and the built till as child processes.
import { spawn } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
export async function startServers({ quiet = true } = {}) {
  const run = (cwd, args) => spawn(process.execPath, args, { cwd: root + cwd, stdio: quiet ? 'ignore' : 'inherit' });
  const children = [
    run('apps/api', ['--env-file=../../.env', 'src/server.ts']),
    run('apps/till', ['node_modules/vite/bin/vite.js', 'preview']),
  ];
  for (const url of ['http://127.0.0.1:56060/dev/token?till=MAD-1', 'http://127.0.0.1:5180/']) {
    for (let i = 0; ; i++) {
      if (children.some(c => c.exitCode !== null)) throw new Error('a server stopped while starting: is the port in use?');
      if ((await fetch(url).catch(() => null))?.ok) break;
      if (i > 100) throw new Error(`no answer from ${url}`);
      await new Promise(r => setTimeout(r, 200));
    }
  }
  return () => children.forEach(c => c.kill());
}
