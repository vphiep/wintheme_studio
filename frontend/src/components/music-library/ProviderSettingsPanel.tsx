import { useState, type ReactNode } from 'react';
import { Check, Loader2, LogIn, LogOut } from 'lucide-react';
import { useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import { useMusicLibraryStore } from '../../stores/useMusicLibraryStore';
import type { ProviderOverview } from '../../types/musicLibrary';
import { StudioAdvancedSection, StudioBadge, StudioButton } from '../studio/StudioPrimitives';
import { ProviderBadge } from './shared';
import { SpotifySetup } from './SpotifySetup';

const inputClass =
  'h-8 min-w-0 flex-1 rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2.5 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-white/50';

function SavedTick({ show }: { show: boolean }) {
  const { t } = useI18n();
  if (!show) return null;
  return (
    <span className="inline-flex items-center gap-1 text-[10.5px] text-emerald-300">
      <Check className="h-3 w-3" />
      {t('library:providers.saved')}
    </span>
  );
}

function ProviderCard({ overview, children }: { overview: ProviderOverview; children: ReactNode }) {
  const { t } = useI18n();
  const caps = overview.capabilities;
  const chips = [
    caps.import_public_playlists && 'public',
    caps.import_private_playlists && 'private',
    caps.requires_user_sign_in && 'signIn',
    caps.open_in_provider && 'openIn',
    !caps.in_app_playback && 'noInAppPlayback',
  ].filter(Boolean) as string[];
  return (
    <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-1)] p-3">
      <div className="flex items-center justify-between gap-2">
        <ProviderBadge provider={overview.provider} />
        <StudioBadge
          active={overview.access.state === 'ready'}
          label={t(`library:providers.status.${overview.access.state}`)}
        />
      </div>
      <div className="flex flex-wrap gap-1">
        {chips.map((c) => (
          <span
            key={c}
            className="rounded border border-[var(--border-subtle)] bg-[var(--app-bg)] px-1.5 py-px text-[10px] text-[var(--text-secondary)]"
          >
            {t(`library:providers.capabilities.${c}`)}
          </span>
        ))}
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-[10.5px] leading-snug text-[var(--text-secondary)]">
        {caps.limitations.map((code) => (
          <li key={code}>{t(`library:providers.limitations.${code}`)}</li>
        ))}
      </ul>
      <div className="border-t border-[var(--border-subtle)] pt-2.5">{children}</div>
    </div>
  );
}

export function ProviderSettingsPanel({ defaultOpen }: { defaultOpen: boolean }) {
  const { t } = useI18n();
  const settings = useMusicLibraryStore((s) => s.settings);
  const settingsError = useMusicLibraryStore((s) => s.settingsError);
  const spotifyConnecting = useMusicLibraryStore((s) => s.spotifyConnecting);
  const connectSpotify = useMusicLibraryStore((s) => s.connectSpotify);
  const loadSettings = useMusicLibraryStore((s) => s.loadSettings);
  const saveSpotifyClientId = useMusicLibraryStore((s) => s.saveSpotifyClientId);
  const saveYoutubeKey = useMusicLibraryStore((s) => s.saveYoutubeKey);
  const saveSoundcloud = useMusicLibraryStore((s) => s.saveSoundcloud);
  const [ytKey, setYtKey] = useState('');
  const [scId, setScId] = useState('');
  const [scSecret, setScSecret] = useState('');
  const [savedFlag, setSavedFlag] = useState<'youtube' | 'soundcloud' | null>(null);

  const flashSaved = (which: 'youtube' | 'soundcloud') => {
    setSavedFlag(which);
    window.setTimeout(() => setSavedFlag((v) => (v === which ? null : v)), 1800);
  };

  const byProvider = (p: string) => settings?.providers.find((o) => o.provider === p);
  const youtube = byProvider('youtube');
  const spotify = byProvider('spotify');
  const soundcloud = byProvider('soundcloud');
  const spotifyStatus = settings?.spotify;

  return (
    <div id="music-providers">
      <StudioAdvancedSection
        title={t('library:providers.title')}
        description={t('library:providers.description')}
        defaultOpen={defaultOpen}
      >
        {settingsError && <p className="text-[11px] text-amber-200/90">{settingsError}</p>}
        {!settings ? (
          settingsError ? null : (
            <div className="flex justify-center py-4 text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" />
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {youtube && (
              <ProviderCard overview={youtube}>
                <p className="mb-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                  {t('library:providers.youtubeKey')}
                  <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                    · {t(`library:providers.source.${settings.credentials.youtube.source}`)}
                  </span>
                </p>
                <form
                  className="flex items-center gap-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveYoutubeKey(ytKey).then((ok) => {
                      if (ok) {
                        setYtKey('');
                        flashSaved('youtube');
                      }
                    });
                  }}
                >
                  <input
                    type="password"
                    autoComplete="off"
                    value={ytKey}
                    onChange={(e) => setYtKey(e.target.value)}
                    placeholder={t('library:providers.youtubeKeyPlaceholder')}
                    aria-label={t('library:providers.youtubeKey')}
                    className={inputClass}
                  />
                  <StudioButton size="sm" type="submit" disabled={!ytKey.trim()}>
                    {t('library:providers.save')}
                  </StudioButton>
                </form>
                <div className="mt-1.5 flex items-center gap-2">
                  {settings.credentials.youtube.source === 'user' && (
                    <StudioButton size="sm" variant="ghost" onClick={() => void saveYoutubeKey(null)}>
                      {t('library:providers.remove')}
                    </StudioButton>
                  )}
                  <SavedTick show={savedFlag === 'youtube'} />
                </div>
              </ProviderCard>
            )}

            {spotify && spotifyStatus && (
              <ProviderCard overview={spotify}>
                {spotify.access.state === 'not_configured' ? (
                  <SpotifySetup redirectUri={spotifyStatus.redirect_uri} inputClass={inputClass} />
                ) : spotifyStatus.connected && spotify.access.state === 'ready' ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] text-[var(--text-primary)]">
                      {spotifyStatus.account_name
                        ? t('library:providers.spotifyConnected', {
                            name: spotifyStatus.account_name,
                          })
                        : t('library:providers.spotifyConnectedNoName')}
                    </span>
                    <StudioButton
                      size="sm"
                      variant="ghost"
                      onClick={() =>
                        void tauriClient.disconnectSpotifyOAuth().finally(() => void loadSettings())
                      }
                    >
                      <LogOut className="h-3 w-3" />
                      {t('library:providers.spotifyDisconnect')}
                    </StudioButton>
                  </div>
                ) : (
                  <StudioButton size="sm" disabled={spotifyConnecting} onClick={() => void connectSpotify()}>
                    {spotifyConnecting ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <LogIn className="h-3 w-3" />
                    )}
                    {spotifyConnecting
                      ? t('library:import.signingIn')
                      : spotify.access.state === 'needs_reconsent'
                        ? t('library:import.reconsent')
                        : t('library:import.signIn', { provider: 'Spotify' })}
                  </StudioButton>
                )}
                {spotifyStatus.client_id_source === 'user' && (
                  <div className="mt-1.5">
                    <StudioButton size="sm" variant="ghost" onClick={() => void saveSpotifyClientId('')}>
                      {t('library:providers.spotifySetup.change')}
                    </StudioButton>
                  </div>
                )}
              </ProviderCard>
            )}

            {soundcloud && (
              <ProviderCard overview={soundcloud}>
                <form
                  className="space-y-1.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void saveSoundcloud(scId, scSecret).then((ok) => {
                      if (ok) {
                        setScId('');
                        setScSecret('');
                        flashSaved('soundcloud');
                      }
                    });
                  }}
                >
                  <p className="text-[11px] font-medium text-[var(--text-primary)]">
                    {t('library:providers.soundcloudId')}
                    <span className="ml-1.5 font-normal text-[var(--text-muted)]">
                      · {t(`library:providers.source.${settings.credentials.soundcloud.source}`)}
                    </span>
                  </p>
                  <input
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={scId}
                    onChange={(e) => setScId(e.target.value)}
                    aria-label={t('library:providers.soundcloudId')}
                    className={`${inputClass} w-full`}
                  />
                  <input
                    type="password"
                    autoComplete="off"
                    value={scSecret}
                    onChange={(e) => setScSecret(e.target.value)}
                    placeholder={t('library:providers.soundcloudSecret')}
                    aria-label={t('library:providers.soundcloudSecret')}
                    className={`${inputClass} w-full`}
                  />
                  <div className="flex items-center gap-2">
                    <StudioButton size="sm" type="submit" disabled={!scId.trim() || !scSecret.trim()}>
                      {t('library:providers.save')}
                    </StudioButton>
                    {settings.credentials.soundcloud.configured && (
                      <StudioButton size="sm" variant="ghost" onClick={() => void saveSoundcloud(null, null)}>
                        {t('library:providers.remove')}
                      </StudioButton>
                    )}
                    <SavedTick show={savedFlag === 'soundcloud'} />
                  </div>
                </form>
              </ProviderCard>
            )}
          </div>
        )}
      </StudioAdvancedSection>
    </div>
  );
}
