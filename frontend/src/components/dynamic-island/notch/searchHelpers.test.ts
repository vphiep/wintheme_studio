import test from 'node:test';
import assert from 'node:assert/strict';
import type { SearchResult } from '../../../types/liquidGlass.ts';
import {
  groupSearchResults,
  isFreshSearchResponse,
  moveSelectionIndex,
  resolvePrimarySearchActionId,
} from './searchHelpers.ts';

const MOCK_RESULTS: SearchResult[] = [
  {
    id: 'file:report',
    type: 'file',
    title: 'Word_Report.docx',
    source: 'local_index',
    actions: [
      { id: 'open', label: 'Open', primary: true },
      { id: 'reveal', label: 'Reveal', primary: false },
    ],
  },
  {
    id: 'app:word',
    type: 'application',
    title: 'Word',
    source: 'start_menu',
    actions: [{ id: 'open', label: 'Open', primary: true }],
  },
  {
    id: 'setting:display',
    type: 'setting',
    title: 'Display Settings',
    source: 'windows_settings',
    actions: [{ id: 'open_setting', label: 'Open Setting', primary: true }],
  },
];

test('groupSearchResults orders groups consistently (application, setting, folder, file)', () => {
  const { groups, flatOrdered } = groupSearchResults(MOCK_RESULTS);
  assert.deepEqual(
    groups.map((g) => g.type),
    ['application', 'setting', 'file'],
  );
  assert.deepEqual(
    flatOrdered.map((r) => r.id),
    ['app:word', 'setting:display', 'file:report'],
  );
});

test('isFreshSearchResponse drops cancelled or stale out-of-order search responses', () => {
  assert.equal(isFreshSearchResponse({ requestId: 5, cancelled: false }, 5), true);
  assert.equal(isFreshSearchResponse({ requestId: 4, cancelled: false }, 5), false);
  assert.equal(isFreshSearchResponse({ requestId: 5, cancelled: true }, 5), false);
});

test('moveSelectionIndex navigates up/down with clean wrap-around and empty guard', () => {
  assert.equal(moveSelectionIndex(-1, 0, 'down'), -1);
  assert.equal(moveSelectionIndex(-1, 3, 'down'), 0);
  assert.equal(moveSelectionIndex(0, 3, 'down'), 1);
  assert.equal(moveSelectionIndex(2, 3, 'down'), 0);
  assert.equal(moveSelectionIndex(0, 3, 'up'), 2);
});

test('resolvePrimarySearchActionId picks primary action safely', () => {
  assert.equal(resolvePrimarySearchActionId(MOCK_RESULTS[0]), 'open');
  assert.equal(resolvePrimarySearchActionId(MOCK_RESULTS[2]), 'open_setting');
});
