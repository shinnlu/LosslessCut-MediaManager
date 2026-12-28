// Copies the unpacked Windows build to a fixed folder outside `dist`, so that it can be pinned to the taskbar:
// electron-builder empties `dist/win-unpacked` on every build, and Windows removes pins whose target doesn't exist.
import assert from 'node:assert';
import { existsSync } from 'node:fs';
import { open, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execa } from 'execa';

const { productName } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const { LOCALAPPDATA } = process.env;
assert.ok(process.platform === 'win32' && LOCALAPPDATA, 'This script only runs on Windows');

const exeName = `${productName}.exe`;
const sourceDir = fileURLToPath(new URL('../dist/win-unpacked', import.meta.url));
const installDir = join(LOCALAPPDATA, 'Programs', productName);
const installedExe = join(installDir, exeName);

// The copy deletes other files in the destination, so never run it with an incomplete source
assert.ok(existsSync(join(sourceDir, exeName)), `${join(sourceDir, exeName)} is missing. Run yarn pack-win-dir first`);

// Windows doesn't allow writing to the exe of a running program. Check it first, to not leave a half updated app
if (existsSync(installedExe)) {
  try {
    await (await open(installedExe, 'r+')).close();
  } catch (err) {
    console.error(`Cannot write to ${installedExe}. Close ${productName}, then run: node script/installWin.ts`);
    throw err;
  }
}

// robocopy overwrites the files in place, so the exe that is pinned never disappears.
const { exitCode } = await execa('robocopy', [sourceDir, installDir, '/MIR', '/R:3', '/W:1', '/NFL', '/NDL', '/NP'], { stdio: 'inherit', reject: false });
// Exit codes below 8 mean success
assert.ok(exitCode != null && exitCode < 8, `robocopy failed with exit code ${exitCode}`);

console.log(`Installed to ${installedExe}`);
