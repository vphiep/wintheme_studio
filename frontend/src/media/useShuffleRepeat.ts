import { useEffect, useState } from 'react';
import { tauriClient } from '../services/tauriClient';
import type { MediaSessionInfo } from '../types/liquidGlass';

type RepeatMode = 'none' | 'track' | 'list';
const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { none: 'list', list: 'track', track: 'none' };

/**
 * Real shuffle / repeat for the active Windows media session. Changes are applied optimistically
 * and reconciled when the backend re-emits the session state. Disabled when the source app does
 * not expose shuffle/repeat to Windows (e.g. many browsers).
 */
export function useShuffleRepeat(media: MediaSessionInfo) {
  const [shuffle, setShuffle] = useState(Boolean(media.shuffle_active));
  const [repeat, setRepeat] = useState<RepeatMode>(media.repeat_mode ?? 'none');

  useEffect(() => setShuffle(Boolean(media.shuffle_active)), [media.shuffle_active, media.track_id]);
  useEffect(() => setRepeat(media.repeat_mode ?? 'none'), [media.repeat_mode, media.track_id]);

  const canShuffle = Boolean(media.has_session && media.can_shuffle);
  const canRepeat = Boolean(media.has_session && media.can_repeat);

  const toggleShuffle = () => {
    if (!canShuffle) return;
    const next = !shuffle;
    setShuffle(next);
    void tauriClient.setMediaShuffleRepeat(next ? 'shuffle_on' : 'shuffle_off').catch(() => setShuffle(!next));
  };

  const cycleRepeat = () => {
    if (!canRepeat) return;
    const prev = repeat;
    const next = NEXT_REPEAT[prev];
    setRepeat(next);
    void tauriClient.setMediaShuffleRepeat(`repeat_${next}`).catch(() => setRepeat(prev));
  };

  return { shuffle, repeat, canShuffle, canRepeat, toggleShuffle, cycleRepeat };
}
