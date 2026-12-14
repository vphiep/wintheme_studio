import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApplicationInfo } from '../../../types/liquidGlass.ts';
import {
  collectTargetsMissingIcons,
  filterInstalledApps,
  mergeResolvedIconsIntoPinned,
  resolveAppIconViewModel,
  sanitizeAppIconUri,
  type PinnedAppIdentityLike,
} from './appIconDisplay.ts';

const SAMPLE_APPS: ApplicationInfo[] = [
  {
    id: 'aumid:microsoft.windowsnotepad',
    name: 'Notepad',
    target: 'C:\\Users\\Admin\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\Notepad.lnk',
    executablePath: 'C:\\Windows\\System32\\notepad.exe',
    publisher: 'Microsoft Corporation',
    source: 'start_menu',
    icon: {
      cacheKey: 'v1_0123456789abcdef0123456789abcdef',
      uri: 'http://appicon.localhost/v1_0123456789abcdef0123456789abcdef.png',
    },
  },
  {
    id: 'aumid:microsoft.windowscalculator_8wekyb3d8bbwe!app',
    name: 'Calculator',
    target: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
    appUserModelId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
    packageFamilyName: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe',
    source: 'msix',
    icon: {
      cacheKey: 'v1_fedcba9876543210fedcba9876543210',
      uri: 'http://appicon.localhost/v1_fedcba9876543210fedcba9876543210.png',
    },
  },
  {
    id: 'exe:c:/tools/notes.exe',
    name: 'Dev Notes',
    target: 'C:\\Tools\\notes.exe',
    executablePath: 'C:\\Tools\\notes.exe',
    source: 'start_menu',
  },
];

test('sanitizeAppIconUri accepts only isolated appicon protocol or safe PNG data URLs', () => {
  assert.equal(
    sanitizeAppIconUri('http://appicon.localhost/v1_0123456789abcdef0123456789abcdef.png'),
    'http://appicon.localhost/v1_0123456789abcdef0123456789abcdef.png',
  );
  assert.equal(
    sanitizeAppIconUri('appicon://localhost/v1_0123456789abcdef0123456789abcdef.png'),
    'appicon://localhost/v1_0123456789abcdef0123456789abcdef.png',
  );
  assert.equal(sanitizeAppIconUri('file:///C:/Windows/notepad.exe'), undefined);
  assert.equal(sanitizeAppIconUri('https://example.com/evil.png'), undefined);
  assert.equal(sanitizeAppIconUri('javascript:alert(1)'), undefined);
  assert.equal(sanitizeAppIconUri(''), undefined);
});

test('resolveAppIconViewModel handles loading, loaded, error fallback, and missing icon states', () => {
  const uri = 'http://appicon.localhost/v1_0123456789abcdef0123456789abcdef.png';

  // Loading state: image mounts for async load while fallback stays visible
  const loading = resolveAppIconViewModel(uri, null, null);
  assert.equal(loading.showImage, true);
  assert.equal(loading.isLoaded, false);
  assert.equal(loading.showFallback, true);

  // Real icon rendered cleanly once onLoad fires
  const loaded = resolveAppIconViewModel(uri, uri, null);
  assert.equal(loaded.showImage, true);
  assert.equal(loaded.isLoaded, true);
  assert.equal(loaded.showFallback, false);

  // Failed extraction falls back cleanly without broken img tag
  const failed = resolveAppIconViewModel(uri, null, uri);
  assert.equal(failed.showImage, false);
  assert.equal(failed.isLoaded, false);
  assert.equal(failed.showFallback, true);

  // Missing icon metadata shows fallback immediately
  const missing = resolveAppIconViewModel(undefined, null, null);
  assert.equal(missing.showImage, false);
  assert.equal(missing.showFallback, true);
});

test('filterInstalledApps searches synchronously across name, path, and publisher without touching icons', () => {
  assert.equal(filterInstalledApps(SAMPLE_APPS, '').length, 3);
  assert.equal(filterInstalledApps(SAMPLE_APPS, 'calc').map((a) => a.name).join(','), 'Calculator');
  assert.equal(filterInstalledApps(SAMPLE_APPS, 'notepad.exe').map((a) => a.name).join(','), 'Notepad');
  assert.equal(filterInstalledApps(SAMPLE_APPS, 'microsoft corporation').length, 1);

  // Repeated filtering leaves icon URI references untouched (zero re-extraction).
  const beforeUri = SAMPLE_APPS[0].icon?.uri;
  const pass1 = filterInstalledApps(SAMPLE_APPS, 'n');
  const pass2 = filterInstalledApps(SAMPLE_APPS, 'no');
  const pass3 = filterInstalledApps(SAMPLE_APPS, 'not');
  assert.equal(pass1[0].icon?.uri, beforeUri);
  assert.equal(pass2[0].icon?.uri, beforeUri);
  assert.equal(pass3[0].icon?.uri, beforeUri);

  // Relevance ranking puts exact / prefix name matches (e.g. "Word") before target/publisher substring matches.
  const wordRanking = filterInstalledApps(
    [
      { name: '1Password', target: 'C:\\Tools\\1password.exe', publisher: 'AgileBits' },
      { name: 'Microsoft Word 2016', target: 'C:\\Office\\winword.exe' },
      { name: 'Word', target: 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs\\Word.lnk' },
    ],
    'word',
  );
  assert.deepEqual(
    wordRanking.map((a) => a.name),
    ['Word', 'Microsoft Word 2016', '1Password'],
  );
});

test('collectTargetsMissingIcons and mergeResolvedIconsIntoPinned avoid redundant state updates', () => {
  const pinned: PinnedAppIdentityLike[] = [
    {
      id: 'builtin-explorer',
      label: 'Explorer',
      target: 'explorer.exe',
      iconKey: 'folder',
      accent: '#38BDF8',
    },
    {
      id: 'app-calc',
      label: 'Calculator',
      target: 'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
      iconKey: 'calc',
      accent: '#34D399',
    },
    {
      id: 'app-notes',
      label: 'Notepad',
      target: 'C:\\Windows\\System32\\notepad.exe',
      iconKey: 'notes',
      accent: '#A78BFA',
    },
  ];

  assert.deepEqual(collectTargetsMissingIcons(pinned), [
    'explorer.exe',
    'shell:AppsFolder\\Microsoft.WindowsCalculator_8wekyb3d8bbwe!App',
    'C:\\Windows\\System32\\notepad.exe',
  ]);

  const firstMerge = mergeResolvedIconsIntoPinned(pinned, SAMPLE_APPS);
  assert.equal(firstMerge.changed, true);
  assert.equal(
    firstMerge.items[1].iconUri,
    'http://appicon.localhost/v1_fedcba9876543210fedcba9876543210.png',
  );
  // Matches Notepad via normalized executablePath too
  assert.equal(
    firstMerge.items[2].iconUri,
    'http://appicon.localhost/v1_0123456789abcdef0123456789abcdef.png',
  );

  // Merging the exact same resolved catalog again is an idempotent no-op
  const secondMerge = mergeResolvedIconsIntoPinned(firstMerge.items, SAMPLE_APPS);
  assert.equal(secondMerge.changed, false);
});
