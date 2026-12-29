// pnpm owner:create. You type the password; it is not shown, logged or put on a command line.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { createOwner } from './owner.ts';

let muted = false;
const output = new Writable({ write(chunk, _, done) { if (!muted) process.stdout.write(chunk); done(); } });
const terminal = createInterface({ input: process.stdin, output, terminal: true });
const ask = (question: string, hidden = false) => new Promise<string>(answer => {
  muted = false;
  terminal.question(question, a => { if (hidden) process.stdout.write('\n'); answer(a.trim()); });
  muted = hidden;
});

const businessId = (await ask('Business id (Enter for the sample shop): ')) || '00000000-0000-4000-8000-000000000001';
const name = await ask('Your name: ');
const email = await ask('Email: ');
const password = await ask('Password (12 characters or more): ', true);
terminal.close();
try {
  await createOwner({ businessId, name, email, password });
  console.log('Owner account made. Set up the authenticator app at first sign-in.');
} catch (e) {
  // never print the whole error: a failed request can carry what was typed
  console.error(`No account made: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
}
