import { useEffect, useState } from 'react';
import { useI18n } from '../localization';
import { useMusicLibraryStore } from '../stores/useMusicLibraryStore';
import { StudioPageHeader } from '../components/studio/StudioPrimitives';
import { AccountPlaylists } from '../components/music-library/AccountPlaylists';
import { ImportPanel } from '../components/music-library/ImportPanel';
import { LibraryBrowser } from '../components/music-library/LibraryBrowser';
import { ProviderSettingsPanel } from '../components/music-library/ProviderSettingsPanel';

export function LibraryPage() {
  const { t } = useI18n();
  const init = useMusicLibraryStore((s) => s.init);
  // Bumping the nonce remounts the (collapsible) credentials section opened, then scrolls to it.
  const [credentialsNonce, setCredentialsNonce] = useState(0);

  useEffect(() => init(), [init]);

  useEffect(() => {
    if (credentialsNonce === 0) return;
    const id = window.requestAnimationFrame(() =>
      document.getElementById('music-providers')?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
    return () => window.cancelAnimationFrame(id);
  }, [credentialsNonce]);

  return (
    <div className="space-y-6">
      <StudioPageHeader title={t('library:title')} description={t('library:subtitle')} />
      <div id="music-import" className="scroll-mt-4">
        <ImportPanel onOpenCredentials={() => setCredentialsNonce((n) => n + 1)} />
      </div>
      <AccountPlaylists />
      <LibraryBrowser />
      <ProviderSettingsPanel key={`providers-${credentialsNonce}`} defaultOpen={credentialsNonce > 0} />
    </div>
  );
}
