import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_QUICK_ACTIVE_COLOR,
  getQuickActiveTone,
  hexWithAlpha,
  isLightHexColor,
  normalizeQuickActiveColor,
} from './quickColor.ts';

test('normalizeQuickActiveColor accepts valid hex and falls back safely', () => {
  assert.equal(normalizeQuickActiveColor('#38bdf8'), '#38BDF8');
  assert.equal(normalizeQuickActiveColor('34d399'), '#34D399');
  assert.equal(normalizeQuickActiveColor('invalid'), DEFAULT_QUICK_ACTIVE_COLOR);
  assert.equal(normalizeQuickActiveColor(undefined), DEFAULT_QUICK_ACTIVE_COLOR);
});

test('getQuickActiveTone selects dark text on bright colors and light text on deep colors', () => {
  assert.equal(isLightHexColor('#C4B5FD'), true);
  assert.equal(getQuickActiveTone('#C4B5FD').textColor, '#090D16');

  assert.equal(isLightHexColor('#2563EB'), false);
  assert.equal(getQuickActiveTone('#2563EB').textColor, '#FFFFFF');
});

test('hexWithAlpha clamps alpha and formats rgba string', () => {
  assert.equal(hexWithAlpha('#C4B5FD', 0.5), 'rgba(196, 181, 253, 0.5)');
  assert.equal(hexWithAlpha('#38BDF8', 2), 'rgba(56, 189, 248, 1)');
});
