import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const bridgeDir = path.dirname(fileURLToPath(import.meta.url));
const setupExe = path.join(bridgeDir, 'dist', 'GrowFast-Printer-Setup.exe');
const shaFile = path.join(bridgeDir, 'dist', 'GrowFast-Printer-Setup.exe.sha256');

describe('GrowFast-Printer-Setup.exe v2.1.0 Installer Packaging & Lifecycle', () => {
  it('exists with matching SHA256 file and passes --verify-payload integrity check', () => {
    assert.equal(fs.existsSync(setupExe), true, 'GrowFast-Printer-Setup.exe must exist');
    assert.equal(fs.existsSync(shaFile), true, 'GrowFast-Printer-Setup.exe.sha256 must exist');

    const expectedSha = fs.readFileSync(shaFile, 'utf8').trim().split(/\s+/)[0].toUpperCase();
    const actualSha = crypto
      .createHash('sha256')
      .update(fs.readFileSync(setupExe))
      .digest('hex')
      .toUpperCase();
    assert.equal(actualSha, expectedSha, 'Installer SHA256 must match .sha256 manifest');

    const out = execFileSync(setupExe, ['--verify-payload'], { encoding: 'utf8' });
    assert.match(out, /^PAYLOAD_VERIFIED 2\.1\.0 [0-9a-f]{64}/m);
  });

  it('installs cleanly, upgrades safely with rollback cleanup, and uninstalls in isolated sandbox', () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-setup-sandbox-'));
    const installDir = path.join(tmpRoot, 'PrintBridge');

    try {
      // 1. Fresh sandbox install
      const installOut = execFileSync(setupExe, ['--sandbox', installDir, '--silent'], {
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.match(installOut, /^INSTALL_OK 2\.1\.0/m);

      for (const reqFile of [
        'node.exe',
        'NODE_LICENSE.txt',
        'runtime.sha256',
        'GrowFastPrintingService.exe',
        'Uninstall.exe',
        'server.mjs',
        'driver-pages.mjs',
        'windows-driver.ps1',
        'version.json',
        'sandbox-install.json',
      ]) {
        assert.equal(fs.existsSync(path.join(installDir, reqFile)), true, `Missing ${reqFile}`);
      }

      const ver = JSON.parse(fs.readFileSync(path.join(installDir, 'version.json'), 'utf8'));
      assert.equal(ver.version, '2.1.0');
      assert.equal(ver.signed, false);

      // Verify bundled node.exe hash matches runtime.sha256
      const runtimeSha = fs
        .readFileSync(path.join(installDir, 'runtime.sha256'), 'utf8')
        .trim()
        .split(/\s+/)[0]
        .toLowerCase();
      const installedNodeSha = crypto
        .createHash('sha256')
        .update(fs.readFileSync(path.join(installDir, 'node.exe')))
        .digest('hex')
        .toLowerCase();
      assert.equal(installedNodeSha, runtimeSha);

      // 2. Upgrade / repair replaces older files and cleans .previous backup
      fs.writeFileSync(path.join(installDir, 'obsolete-v2.0.txt'), 'legacy', 'utf8');
      const upgradeOut = execFileSync(setupExe, ['--sandbox', installDir, '--silent'], {
        encoding: 'utf8',
        timeout: 30000,
      });
      assert.match(upgradeOut, /^INSTALL_OK 2\.1\.0/m);
      assert.equal(fs.existsSync(path.join(installDir, 'obsolete-v2.0.txt')), false);
      assert.equal(fs.existsSync(`${installDir}.previous`), false);
      assert.equal(fs.existsSync(path.join(installDir, 'GrowFastPrintingService.exe')), true);

      // 3. Uninstall removes directory completely
      const uninstallOut = execFileSync(
        setupExe,
        ['--sandbox', installDir, '--uninstall', '--silent'],
        { encoding: 'utf8', timeout: 30000 },
      );
      assert.match(uninstallOut, /^UNINSTALL_OK 2\.1\.0/m);
      assert.equal(fs.existsSync(installDir), false);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
