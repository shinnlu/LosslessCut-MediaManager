import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
// eslint-disable-next-line import-js/no-extraneous-dependencies
import { test, expect, beforeAll, afterAll } from 'vitest';

import { computeFingerprint } from './fingerprint.js';

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'llc-fingerprint-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

function makeData(size: number) {
  const data = Buffer.alloc(size);
  for (let i = 0; i < size; i += 1) data[i] = (i * 31 + 7) % 251;
  return data;
}

// Small chunks, so that small test files are not read completely
const chunkSize = 100;

async function fingerprintOf(name: string, data: Buffer) {
  const path = join(dir, name);
  await writeFile(path, data);
  return computeFingerprint(path, { chunkSize });
}

test('same content gives the same fingerprint, regardless of the file name', async () => {
  const data = makeData(1000);
  const a = await fingerprintOf('a.mp4', data);
  const b = await fingerprintOf('b.mkv', data);
  expect(a).toBe(b);
  expect(a).toMatch(/^1000:[\da-f]{8}$/);
});

test('a changed byte in a read chunk gives a different fingerprint', async () => {
  const data = makeData(1000);
  const original = await fingerprintOf('orig.mp4', data);

  for (const position of [0, 450, 999]) {
    const changed = Buffer.from(data);
    changed[position] = (changed[position]! + 1) % 256;
    // eslint-disable-next-line no-await-in-loop
    await expect(fingerprintOf(`changed-${position}.mp4`, changed)).resolves.not.toBe(original);
  }
});

test('a different size gives a different fingerprint', async () => {
  const a = await fingerprintOf('size1.mp4', makeData(1000));
  const b = await fingerprintOf('size2.mp4', makeData(1001));
  expect(a).not.toBe(b);
});

test('small files are read completely', async () => {
  const data = makeData(250);
  const original = await fingerprintOf('small.mp4', data);
  const changed = Buffer.from(data);
  changed[120] = (changed[120]! + 1) % 256;
  await expect(fingerprintOf('small-changed.mp4', changed)).resolves.not.toBe(original);
});

test('empty file', async () => {
  await expect(fingerprintOf('empty.mp4', Buffer.alloc(0))).resolves.toBe('0:00000000');
});
