import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyClipboardText,
  computeSleepDurationMinutes,
  formatMinutesAsClock,
  formatStopwatchMs,
  formatTimerMs,
} from './notchUtilsMath.ts';
import { cleanAppLabelFromPath, DEFAULT_PINNED_APPS, inferAppMeta } from './usePinnedApps.ts';

test('classifyClipboardText identifies links, paths, images, code snippets, and plain text', () => {
  assert.equal(classifyClipboardText('https://github.com/wintheme-studio'), 'link');
  assert.equal(classifyClipboardText('C:\\Users\\Admin\\Desktop\\shot.png'), 'image');
  assert.equal(classifyClipboardText('D:\\Docs\\Theme_Snapshot.json'), 'file');
  assert.equal(classifyClipboardText('const blur = () => { return 28; };'), 'snippet');
  assert.equal(classifyClipboardText('Stand-up with the design team'), 'text');
});

test('computeSleepDurationMinutes handles overnight wrap-around accurately', () => {
  // 23:15 -> 7:30 = 8 h 15 min = 495 min
  assert.equal(computeSleepDurationMinutes(23 * 60 + 15, 7 * 60 + 30), 495);
  // Same-day nap 13:00 -> 14:30 = 90 min
  assert.equal(computeSleepDurationMinutes(13 * 60, 14 * 60 + 30), 90);
});

test('formatMinutesAsClock formats 24h boundary and negative wrap-around cleanly', () => {
  assert.equal(formatMinutesAsClock(7 * 60 + 30), '7:30');
  assert.equal(formatMinutesAsClock(0), '0:00');
  assert.equal(formatMinutesAsClock(1440 + 45), '0:45');
  assert.equal(formatMinutesAsClock(-15), '23:45');
});

test('formatStopwatchMs outputs centisecond precision m:ss.cc', () => {
  assert.equal(formatStopwatchMs(0), '0:00.00');
  assert.equal(formatStopwatchMs(13_170), '0:13.17');
  assert.equal(formatStopwatchMs(72_050), '1:12.05');
});

test('formatTimerMs ceils remaining milliseconds to mm:ss countdown', () => {
  assert.equal(formatTimerMs(0), '00:00');
  assert.equal(formatTimerMs(5 * 60_000), '05:00');
  assert.equal(formatTimerMs(1_200), '00:02');
});

test('pinned apps helpers clean shortcut labels and infer category icons', () => {
  assert.equal(DEFAULT_PINNED_APPS.length, 6);
  assert.equal(cleanAppLabelFromPath('C:\\Program Files\\Google\\Chrome\\chrome.exe'), 'chrome');
  assert.equal(cleanAppLabelFromPath('"C:\\Users\\Me\\Desktop\\Visual Studio Code.lnk"'), 'Visual Studio Code');
  assert.equal(cleanAppLabelFromPath('ms-settings:display'), 'Settings');
  assert.equal(inferAppMeta('Visual Studio Code', 'code.exe').iconKey, 'code');
  assert.equal(inferAppMeta('Google Chrome', 'chrome.exe').iconKey, 'browser');
  assert.equal(inferAppMeta('Windows Terminal', 'wt.exe').iconKey, 'terminal');
});
