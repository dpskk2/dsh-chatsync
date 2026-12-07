import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyGenerationChoices,
  saveGenerationChoice,
  scanMirrorGenerationConflicts,
  selectOrExplain,
} from '../lib/generation-conflict.js';

const id = '2d3e9a70-211e-435c-8a19-96ca24773b83';
const localFile = 'sessions/--Users-skz-Documents-workspace--/' + id + '/session.v4.jsonl.zstd';
const otherFile = 'sessions/--Users-nil-Documents-workspace--/' + id + '/session.v4.jsonl.zstd';

function tree() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chatsync-gen-home-'));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'chatsync-gen-mirror-'));
  fs.mkdirSync(path.dirname(path.join(folder, localFile)), { recursive: true });
  fs.mkdirSync(path.dirname(path.join(folder, otherFile)), { recursive: true });
  fs.writeFileSync(path.join(folder, localFile), Buffer.from('local-log'));
  fs.writeFileSync(path.join(folder, otherFile), Buffer.from('remote-log-longer'));
  fs.mkdirSync(path.dirname(path.join(home, localFile)), { recursive: true });
  fs.writeFileSync(path.join(home, localFile), Buffer.from('local-log'));
  return { home, folder };
}

test('two current logs of one session are listed, and a different generation is not', () => {
  const { home, folder } = tree();
  const older = otherFile.replace('v4', 'v3');
  fs.mkdirSync(path.dirname(path.join(folder, older)), { recursive: true });
  fs.writeFileSync(path.join(folder, older), Buffer.from('old'));
  const conflicts = scanMirrorGenerationConflicts(folder, home);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].sessionId, id);
  assert.equal(conflicts[0].generation, 4);
  assert.equal(conflicts[0].copies[0].local, true);
  assert.equal(conflicts[0].copies[0].file, localFile);
  assert.equal(conflicts[0].copies[1].local, false);
  assert.throws(() => selectOrExplain([localFile, otherFile], folder), /同代多份/);
});

test('keeping one copy moves the other out of the session path', async () => {
  const { home, folder } = tree();
  const saved = saveGenerationChoice(home, folder, id, localFile);
  assert.deepEqual(saved.choice, localFile);
  const mirror = {
    ok: result => result.code === 0,
    git: async args => {
      assert.equal(args[0], 'mv');
      fs.renameSync(path.join(folder, args[3]), path.join(folder, args[4]));
      return { code: 0, out: '', err: '' };
    },
  };
  const moved = await applyGenerationChoices(mirror, folder, {
    [id]: { keep: localFile, archive: [otherFile] },
  });
  assert.equal(moved.length, 1);
  assert.equal(fs.existsSync(path.join(folder, otherFile)), false);
  assert.equal(fs.existsSync(path.join(folder, localFile)), true);
  assert.equal(moved[0].dest.startsWith('recovery/generation-conflicts/' + id + '/'), true);
  assert.equal(fs.existsSync(path.join(folder, moved[0].dest)), true);
  assert.deepEqual([...selectOrExplain([localFile], folder)], [localFile]);
  assert.equal(scanMirrorGenerationConflicts(folder, home).length, 0);
});
