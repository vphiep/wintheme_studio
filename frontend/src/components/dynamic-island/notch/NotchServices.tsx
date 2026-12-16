import { useEffect, useRef } from 'react';
import { useI18n } from '../../../localization';
import { startNotchServices } from './notchStores';
import { POMODORO_ROUNDS, pomodoroMinutes } from './pomodoro';
import { playPleasantChime } from './useNotchUtilities';

/**
 * Mount once in the island overlay webview: starts the clipboard history listener and the
 * timer / bedtime / wake alarm checker so they work even while their views are closed.
 */
export function NotchServices() {
  const { t } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    startNotchServices(
      () => ({
        timerTitle: tRef.current('dynamic-island:utilities.timerFinishedTitle'),
        timerBody: tRef.current('dynamic-island:utilities.timerFinishedBody'),
        pomodoroStarted: (next) => {
          const vars = { round: next.round, total: POMODORO_ROUNDS, minutes: pomodoroMinutes(next.phase) };
          const key =
            next.phase === 'focus' ? 'pomodoroFocus' : next.phase === 'long_break' ? 'pomodoroLongBreak' : 'pomodoroBreak';
          return {
            title: tRef.current(`dynamic-island:utilities.${key}Title`),
            body: tRef.current(`dynamic-island:utilities.${key}Body`, vars),
          };
        },
        pomodoroCycleDone: {
          title: tRef.current('dynamic-island:utilities.pomodoroDoneTitle'),
          body: tRef.current('dynamic-island:utilities.pomodoroDoneBody'),
        },
        bedtimeTitle: tRef.current('dynamic-island:utilities.bedtimeTitle'),
        bedtimeBody: tRef.current('dynamic-island:utilities.bedtimeBody'),
        wakeTitle: tRef.current('dynamic-island:utilities.wakeTitle'),
        wakeBody: tRef.current('dynamic-island:utilities.wakeBody'),
        todoDueBody: (time: string) =>
          tRef.current('dynamic-island:utilities.todoDueBody', { time }),
      }),
      playPleasantChime
    );
  }, []);

  return null;
}
