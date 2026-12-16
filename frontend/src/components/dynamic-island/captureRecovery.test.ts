import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CAPTURE_FAILURES,
  RECOVER_RETRY_MS,
  stepCaptureFailure,
} from './captureRecovery.ts';

test('transient capture failures do not deactivate before MAX_CAPTURE_FAILURES and back off to 2 s retry', () => {
  let failures = 0;
  for (let i = 1; i < MAX_CAPTURE_FAILURES; i++) {
    const d = stepCaptureFailure(failures, 'backdrop capture failed', 33);
    failures = d.failures;
    assert.equal(d.deactivate, false, `failure ${i} keeps live lens active`);
    assert.equal(d.stopPermanently, false);
    assert.equal(d.nextDelayMs, 33);
    assert.equal(d.diagnostics.retryState, 'idle');
  }
  const entered = stepCaptureFailure(failures, 'backdrop capture failed', 33);
  assert.equal(entered.failures, MAX_CAPTURE_FAILURES);
  assert.equal(entered.deactivate, true);
  assert.equal(entered.stopPermanently, false, 'transient errors must NEVER permanently stop live capture');
  assert.equal(entered.nextDelayMs, RECOVER_RETRY_MS);
  assert.equal(entered.diagnostics.status, 'retrying');
  assert.equal(entered.diagnostics.retryState, 'backoff');
  assert.equal(entered.diagnostics.retryIntervalMs, 2000);
});

test('only unsupported capture affinity permanently disables the live lens', () => {
  const d = stepCaptureFailure(
    MAX_CAPTURE_FAILURES - 1,
    'WDA_EXCLUDEFROMCAPTURE is not supported',
    33
  );
  assert.equal(d.deactivate, true);
  assert.equal(d.stopPermanently, true);
  assert.equal(d.diagnostics.status, 'unsupported');
  assert.equal(d.diagnostics.retryState, 'stopped');
});
