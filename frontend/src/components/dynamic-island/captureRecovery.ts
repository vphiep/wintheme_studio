/**
 * Pure retry / backoff state transitions for native live backdrop capture (`useLiveBackdropLens`).
 * Kept free of React and Tauri imports so it can be unit-tested deterministically.
 */

export const MAX_CAPTURE_FAILURES = 4;
/** After a run of failed captures (secure desktop, display change), retry this often. */
export const RECOVER_RETRY_MS = 2000;

export interface LiveLensDiagnostics {
  status: 'disabled' | 'starting' | 'active' | 'retrying' | 'unsupported';
  failureCount: number;
  retryState: 'idle' | 'backoff' | 'stopped';
  retryIntervalMs: number;
}

export const INITIAL_LIVE_LENS_DIAGNOSTICS: LiveLensDiagnostics = {
  status: 'disabled',
  failureCount: 0,
  retryState: 'idle',
  retryIntervalMs: 0,
};

export interface CaptureRecoveryDecision {
  failures: number;
  deactivate: boolean;
  stopPermanently: boolean;
  nextDelayMs: number;
  diagnostics: LiveLensDiagnostics;
}

/** Computes the next capture-failure state: transient errors back off to 2 s retry and recover. */
export function stepCaptureFailure(
  prevFailures: number,
  errorMessage: string,
  currentIntervalMs: number
): CaptureRecoveryDecision {
  const failures = prevFailures + 1;
  const unsupported = errorMessage.includes('not supported');
  const enteredBackoff = failures >= MAX_CAPTURE_FAILURES;
  const stopPermanently = unsupported && enteredBackoff;
  if (stopPermanently) {
    return {
      failures,
      deactivate: true,
      stopPermanently: true,
      nextDelayMs: 0,
      diagnostics: {
        status: 'unsupported',
        failureCount: failures,
        retryState: 'stopped',
        retryIntervalMs: 0,
      },
    };
  }
  if (enteredBackoff) {
    return {
      failures,
      deactivate: true,
      stopPermanently: false,
      nextDelayMs: RECOVER_RETRY_MS,
      diagnostics: {
        status: 'retrying',
        failureCount: failures,
        retryState: 'backoff',
        retryIntervalMs: RECOVER_RETRY_MS,
      },
    };
  }
  return {
    failures,
    deactivate: false,
    stopPermanently: false,
    nextDelayMs: currentIntervalMs,
    diagnostics: {
      status: 'retrying',
      failureCount: failures,
      retryState: 'idle',
      retryIntervalMs: currentIntervalMs,
    },
  };
}
