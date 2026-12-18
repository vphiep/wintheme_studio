import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHELF_MAX_ITEMS,
  SHELF_STORAGE_KEY,
  attachIslandDragDropListener,
  isValidShelfPath,
  mergeShelfItems,
  normalizeShelfPath,
  readShelfItems,
  resolveIslandDropAction,
  shelfPathKey,
  writeShelfItems,
  type NativeDragDropPayload,
} from './useFileShelf.ts';
import { isQueueSupportedPath } from '../../../media/queueHelpers.ts';

test('path validation accepts Windows absolute files, folders, UNC paths, and rejects unsupported values', () => {
  assert.equal(isValidShelfPath('C:\\Users\\Alice\\Desktop\\report.pdf'), true);
  assert.equal(isValidShelfPath('D:/Projects/WinTheme/'), true);
  assert.equal(isValidShelfPath('\\\\fileserver\\shared\\notes.txt'), true);
  assert.equal(isValidShelfPath('\\\\?\\C:\\VeryLongPath\\file.docx'), true);
  assert.equal(normalizeShelfPath('  C:\\Users\\Alice\\Docs\\  '), 'C:\\Users\\Alice\\Docs');
  assert.equal(normalizeShelfPath('C:\\'), 'C:\\');

  assert.equal(isValidShelfPath(''), false);
  assert.equal(isValidShelfPath('   '), false);
  assert.equal(isValidShelfPath('relative\\file.txt'), false);
  assert.equal(isValidShelfPath('https://example.com/file.pdf'), false);
  assert.equal(isValidShelfPath('C:\\bad\npath.txt'), false);
  assert.equal(isValidShelfPath('C:\\bad\0path.txt'), false);
});

test('mergeShelfItems handles single-file, multi-file, and folder drops while respecting SHELF_MAX_ITEMS', () => {
  const single = mergeShelfItems([], ['C:\\Users\\Alice\\Desktop\\spec.pdf'], 1000);
  assert.equal(single.added.length, 1);
  assert.deepEqual(single.items[0], {
    path: 'C:\\Users\\Alice\\Desktop\\spec.pdf',
    name: 'spec.pdf',
    ext: 'pdf',
    addedAt: 1000,
  });

  const multi = mergeShelfItems(
    single.items,
    ['C:\\Users\\Alice\\Photos\\cover.PNG', 'C:\\Users\\Alice\\Projects\\'],
    2000,
  );
  assert.equal(multi.added.length, 2);
  assert.equal(multi.items.length, 3);
  assert.equal(multi.items[0].name, 'cover.PNG');
  assert.equal(multi.items[0].ext, 'png');
  assert.equal(multi.items[1].path, 'C:\\Users\\Alice\\Projects');
  assert.equal(multi.items[1].name, 'Projects');
  assert.equal(multi.items[1].ext, '');

  const overflowPaths = Array.from({ length: SHELF_MAX_ITEMS + 6 }, (_, i) => `C:\\Temp\\f${i}.txt`);
  const capped = mergeShelfItems([], overflowPaths, 3000);
  assert.equal(capped.items.length, SHELF_MAX_ITEMS);
  assert.equal(capped.items[0].name, 'f0.txt');
});

test('mergeShelfItems deduplicates case-insensitively across slashes, trailing separators, and within-batch duplicates', () => {
  const existing = mergeShelfItems([], ['C:\\Users\\Alice\\Docs\\Plan.PDF'], 1000).items;
  const second = mergeShelfItems(
    existing,
    [
      'c:/users/alice/docs/plan.pdf',
      'C:\\Users\\Alice\\Docs\\New.txt',
      'c:\\users\\alice\\docs\\new.txt',
      'not-a-valid-path',
      'https://example.com',
    ],
    2000,
  );
  assert.equal(second.added.length, 1);
  assert.equal(second.added[0].path, 'C:\\Users\\Alice\\Docs\\New.txt');
  assert.equal(second.items.length, 2);
  assert.equal(shelfPathKey('C:\\Folder\\'), shelfPathKey('c:/folder'));
});

test('resolveIslandDropAction routes audio/apps cleanly and never drops non-audio files in mixed batches', () => {
  const pureAudio = resolveIslandDropAction(
    ['C:\\Music\\track1.mp3', 'C:\\Music\\track2.flac'],
    'widgets',
    isQueueSupportedPath,
  );
  assert.equal(pureAudio.target, 'queue');
  assert.equal(pureAudio.paths.length, 2);

  // When already viewing Shelf, audio files park on the Shelf.
  const audioOnShelf = resolveIslandDropAction(
    ['C:\\Music\\track1.mp3'],
    'shelf',
    isQueueSupportedPath,
  );
  assert.equal(audioOnShelf.target, 'shelf');

  // Mixed audio + document drop must NOT silently discard the document.
  const mixed = resolveIslandDropAction(
    ['C:\\Music\\track1.mp3', 'C:\\Docs\\notes.pdf'],
    'widgets',
    isQueueSupportedPath,
  );
  assert.equal(mixed.target, 'shelf');
  assert.deepEqual(mixed.paths, ['C:\\Music\\track1.mp3', 'C:\\Docs\\notes.pdf']);

  // Pure shortcuts on Apps tab pin apps; mixed shortcut + doc parks both on Shelf.
  const appsOnly = resolveIslandDropAction(
    ['C:\\Apps\\Tool.exe', 'C:\\Users\\Public\\Desktop\\App.lnk'],
    'apps',
    isQueueSupportedPath,
  );
  assert.equal(appsOnly.target, 'apps');

  const mixedApps = resolveIslandDropAction(
    ['C:\\Apps\\Tool.exe', 'C:\\Docs\\readme.md'],
    'apps',
    isQueueSupportedPath,
  );
  assert.equal(mixedApps.target, 'shelf');
  assert.equal(mixedApps.paths.length, 2);

  const unsupported = resolveIslandDropAction(
    ['', '   ', 'https://example.com/a.txt'],
    'shelf',
    isQueueSupportedPath,
  );
  assert.equal(unsupported.target, 'none');
  assert.deepEqual(unsupported.paths, []);
});

test('shelf storage persistence round-trips valid items and filters malformed entries', () => {
  const store = new Map<string, string>();
  const dispatched: string[] = [];
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    },
    dispatchEvent: (ev: Event) => {
      dispatched.push(ev.type);
      return true;
    },
  };
  try {
    const merged = mergeShelfItems([], ['C:\\Temp\\alpha.txt', 'C:\\Temp\\beta.png'], 5000);
    writeShelfItems(merged.items);
    assert.equal(dispatched.length, 1);
    const restored = readShelfItems();
    assert.equal(restored.length, 2);
    assert.equal(restored[0].path, 'C:\\Temp\\alpha.txt');
    assert.equal(restored[1].path, 'C:\\Temp\\beta.png');

    // Corrupted / invalid entry in storage is ignored safely
    store.set(
      SHELF_STORAGE_KEY,
      JSON.stringify([
        { path: 'C:\\Temp\\valid.txt', name: 'valid.txt', ext: 'txt', addedAt: 1 },
        { path: 'relative.txt', name: 'relative.txt', ext: 'txt', addedAt: 2 },
        { path: 123 },
      ]),
    );
    const sanitized = readShelfItems();
    assert.equal(sanitized.length, 1);
    assert.equal(sanitized[0].path, 'C:\\Temp\\valid.txt');
  } finally {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  }
});

test('attachIslandDragDropListener tracks drag-over state, rejects invalid enter, cleans up on leave/drop/unmount', async () => {
  let listener: ((ev: { payload: NativeDragDropPayload }) => void) | null = null;
  let unlistenCount = 0;
  const activeHistory: boolean[] = [];
  const droppedBatches: string[][] = [];

  const teardown = attachIslandDragDropListener({
    subscribe: async (handler) => {
      listener = handler;
      return () => {
        unlistenCount += 1;
        listener = null;
      };
    },
    onDragActiveChange: (active) => activeHistory.push(active),
    onDropPaths: (paths) => droppedBatches.push(paths),
  });
  await Promise.resolve();
  assert.ok(listener, 'listener should be attached');

  // Unsupported / empty enter does not activate drag-over state and subsequent over stays ignored
  listener!({ payload: { type: 'enter', paths: ['https://example.com'] } });
  listener!({ payload: { type: 'over' } });
  assert.deepEqual(activeHistory, [false]);

  // Valid file enter -> over -> leave resets cleanly
  listener!({ payload: { type: 'enter', paths: ['C:\\Users\\Alice\\a.txt'] } });
  listener!({ payload: { type: 'over' } });
  listener!({ payload: { type: 'leave' } });
  assert.deepEqual(activeHistory, [false, true, true, false]);

  // Valid enter -> drop resets drag-over state and delivers paths
  listener!({ payload: { type: 'enter', paths: ['C:\\Users\\Alice\\a.txt', 'C:\\Users\\Alice\\b.txt'] } });
  listener!({ payload: { type: 'drop', paths: ['C:\\Users\\Alice\\a.txt', 'C:\\Users\\Alice\\b.txt'] } });
  assert.deepEqual(activeHistory, [false, true, true, false, true, false]);
  assert.deepEqual(droppedBatches, [['C:\\Users\\Alice\\a.txt', 'C:\\Users\\Alice\\b.txt']]);

  // Unmount mid-drag clears active drag-over state and invokes unlisten once
  listener!({ payload: { type: 'enter', paths: ['C:\\Users\\Alice\\mid.txt'] } });
  teardown();
  teardown(); // idempotent
  assert.equal(unlistenCount, 1);
  assert.equal(activeHistory[activeHistory.length - 1], false);
});

test('attachIslandDragDropListener unsubscribes immediately if unmounted before async subscribe resolves', async () => {
  let resolveSub!: (unlisten: () => void) => void;
  let unlistenCalls = 0;
  const activeHistory: boolean[] = [];

  const teardown = attachIslandDragDropListener({
    subscribe: () =>
      new Promise<() => void>((resolve) => {
        resolveSub = resolve;
      }),
    onDragActiveChange: (active) => activeHistory.push(active),
    onDropPaths: () => undefined,
  });

  // Dispose BEFORE subscribe resolves
  teardown();
  resolveSub(() => {
    unlistenCalls += 1;
  });
  await Promise.resolve();
  assert.equal(unlistenCalls, 1);
  assert.deepEqual(activeHistory, []);
});
