import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

async function freePort(): Promise<number> {
  const probe = createServer();
  const listening = once(probe, 'listening');
  probe.listen(0, '127.0.0.1');
  await listening;
  const { port } = probe.address() as AddressInfo;
  const closed = once(probe, 'close');
  probe.close();
  await closed;
  return port;
}

// On POSIX an empty PATH prevents platform-opener discovery; Windows may still
// resolve cmd.exe from the system directory.
describe.runIf(process.platform !== 'win32')('birdeye up without a browser opener', () => {
  it.each([false, true])('keeps serving with --no-open=%s', async (noOpen) => {
    const port = await freePort();
    const home = await mkdtemp(join(tmpdir(), 'birdeye-up-'));
    const url = 'http://127.0.0.1:' + port;
    const cli = fileURLToPath(new URL('../bin/birdeye.ts', import.meta.url));
    const args = [cli, 'up', '--demo', '--port', String(port)];
    if (noOpen) args.push('--no-open');
    const child = spawn(process.execPath, args, {
      env: { ...process.env, PATH: home, HOME: home, BIRDEYE_HOME: home },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const closed = once(child, 'close');
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => { stdout += text; });
    child.stderr.setEncoding('utf8').on('data', (text: string) => { stderr += text; });

    try {
      await vi.waitFor(() => {
        expect(child.exitCode, stderr).toBeNull();
        expect(stdout).toContain('BirdEye is up: ' + url);
        if (!noOpen) expect(stderr).toContain('Could not open a browser automatically. Open ' + url + ' manually.');
      }, { timeout: 8000 });

      const response = await fetch(url + '/api/scan');
      expect(response.ok).toBe(true);
      expect(await response.json()).toBeInstanceOf(Array);
      expect(child.exitCode).toBeNull();
      if (noOpen) expect(stderr).not.toContain('Could not open a browser automatically.');
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
      await rm(home, { recursive: true, force: true });
    }
  });
});
