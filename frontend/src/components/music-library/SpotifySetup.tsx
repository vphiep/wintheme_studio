import { useState } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import { useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import { useMusicLibraryStore } from '../../stores/useMusicLibraryStore';
import { StudioButton } from '../studio/StudioPrimitives';

/**
 * First-time Spotify setup. Spotify identifies apps by a Client ID (public, no secret with PKCE);
 * a build without one needs the user's own, which takes three steps on Spotify's dashboard.
 */
export function SpotifySetup({
  redirectUri,
  inputClass,
}: {
  redirectUri: string;
  inputClass: string;
}) {
  const { t } = useI18n();
  const saveSpotifyClientId = useMusicLibraryStore((s) => s.saveSpotifyClientId);
  const connectSpotify = useMusicLibraryStore((s) => s.connectSpotify);
  const [clientId, setClientId] = useState('');
  const [copied, setCopied] = useState(false);

  const copyRedirect = () => {
    void navigator.clipboard
      .writeText(redirectUri)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => undefined);
  };

  return (
    <div className="space-y-2.5 text-[11px] text-[var(--text-secondary)]">
      <p>{t('library:providers.spotifySetup.intro')}</p>
      <ol className="list-decimal space-y-2.5 pl-4 marker:text-[var(--text-muted)]">
        <li>
          <span>{t('library:providers.spotifySetup.create')}</span>
          <div className="mt-1.5">
            <StudioButton size="sm" onClick={() => void tauriClient.musicImportOpenSetup('spotify')}>
              <ExternalLink className="h-3 w-3" />
              {t('library:providers.spotifySetup.openDashboard')}
            </StudioButton>
          </div>
        </li>
        <li>
          <span>{t('library:providers.spotifySetup.redirect')}</span>
          <div className="mt-1.5 flex items-center gap-1.5">
            <code className="min-w-0 flex-1 truncate rounded-md border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 py-1 text-[10.5px] text-[var(--text-primary)]">
              {redirectUri}
            </code>
            <StudioButton size="sm" variant="ghost" onClick={copyRedirect}>
              {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copied ? t('library:providers.spotifySetup.copied') : t('library:providers.spotifySetup.copy')}
            </StudioButton>
          </div>
        </li>
        <li>
          <span>{t('library:providers.spotifySetup.paste')}</span>
          <form
            className="mt-1.5 flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void saveSpotifyClientId(clientId.trim()).then((ok) => {
                if (ok) void connectSpotify();
              });
            }}
          >
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder="Client ID"
              aria-label="Spotify Client ID"
              className={inputClass}
            />
            <StudioButton size="sm" type="submit" disabled={clientId.trim().length < 16}>
              {t('library:providers.spotifySetup.saveAndSignIn')}
            </StudioButton>
          </form>
        </li>
      </ol>
      <p className="text-[var(--text-muted)]">{t('library:providers.spotifySetup.note')}</p>
    </div>
  );
}
