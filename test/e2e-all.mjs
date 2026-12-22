// npm run test:e2e. Every browser file side by side; each prints its own block when it has finished.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const FILES = ['e2e.mjs', 'e2e-app.mjs', 'e2e-edits.mjs', 'e2e-forms.mjs'];

const codes = await Promise.all(FILES.map((file) => new Promise((done) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url))], { stdio: ['ignore', 'pipe', 'pipe'], timeout: 240_000 });
  const out = [];
  child.stdout.on('data', (chunk) => out.push(chunk));
  child.stderr.on('data', (chunk) => out.push(chunk));
  child.on('close', (code) => {
    process.stdout.write(`\n# ${file}${code ? ` (failed, exit ${code})` : ''}\n${Buffer.concat(out)}`);
    done(code);
  });
})));
process.exitCode = codes.every((code) => code === 0) ? 0 : 1;
