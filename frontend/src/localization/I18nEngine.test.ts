import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOCALE, I18nEngine } from './core/I18nEngine.ts';
import { isSupportedLocale } from './core/I18nStore.ts';

test('I18nEngine defaults to en-US and translates across namespaces', () => {
  assert.equal(DEFAULT_LOCALE, 'en-US');
  assert.equal(I18nEngine.translate('en-US', 'common:nav.settings'), 'Settings');
  assert.equal(I18nEngine.translate('vi-VN', 'common:nav.settings'), 'Cài đặt');
  assert.equal(I18nEngine.translate('vi-VN', 'settings:language.title'), 'Ngôn ngữ & Khu vực');
  assert.equal(I18nEngine.translate('vi-VN', 'lighting:quickSettings.openFullStudio'), 'Mở Studio Ánh sáng đầy đủ');
});

test('I18nEngine interpolates parameters cleanly in both languages', () => {
  assert.equal(
    I18nEngine.translate('en-US', 'common:sidebar.windowsBuild', { build: 22631 }),
    'Windows Build 22631'
  );
  assert.equal(
    I18nEngine.translate('vi-VN', 'common:sidebar.windowsBuild', { build: 22631 }),
    'Windows Build 22631'
  );
  assert.equal(
    I18nEngine.translate('en-US', 'lighting:colorCount', { count: 4 }),
    '4 colors'
  );
  assert.equal(
    I18nEngine.translate('vi-VN', 'lighting:colorCount', { count: 4 }),
    '4 màu'
  );
});

test('I18nEngine falls back to key name when missing in both bundles', () => {
  assert.equal(
    I18nEngine.translate('vi-VN', 'settings:nonexistent.key'),
    'settings:nonexistent.key'
  );
});

test('I18nEngine formats media time, numbers, dates, and relative times deterministically', () => {
  assert.equal(I18nEngine.formatMediaTime(0), '0:00');
  assert.equal(I18nEngine.formatMediaTime(65.9), '1:05');
  assert.equal(I18nEngine.formatMediaTime(3661), '1:01:01');
  assert.equal(I18nEngine.formatMediaTime(-5), '0:00');

  const enNum = I18nEngine.formatNumber('en-US', 1234.5);
  assert.ok(enNum.includes('1') && enNum.includes('234'));

  const timeEn = I18nEngine.formatTime('en-US', new Date(2026, 0, 15, 14, 5));
  const dateVi = I18nEngine.formatDate('vi-VN', new Date(2026, 0, 15));
  assert.ok(timeEn.length > 0);
  assert.ok(dateVi.length > 0);
  assert.ok(I18nEngine.formatRelativeTime('en-US', -120).length > 0);
});

test('I18nStore exports validator defaulting unrecognized locales cleanly', () => {
  assert.equal(isSupportedLocale('en-US'), true);
  assert.equal(isSupportedLocale('vi-VN'), true);
  assert.equal(isSupportedLocale('fr-FR'), false);
});
