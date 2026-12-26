const assert = require('node:assert');
const { afterEach, beforeEach, describe, it, mock } = require('node:test');
const { assertCalledWith, settle } = require('./setup');
const everyMinute = require('../lib/every-minute');
const log = require('../lib/log');

const ONE_MINUTE = 60000;
const START = new Date('2022-01-01T00:00:00.000Z').getTime();

describe('everyMinute', () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ['Date', 'setTimeout'], now: START });
  });

  afterEach(() => {
    // everyMinute reschedules itself forever; this drops its pending timer.
    mock.timers.reset();
    mock.restoreAll();
  });

  it('invokes the callback immediately', () => {
    const callback = mock.fn(async () => {});
    everyMinute(callback, START);
    assert.strictEqual(callback.mock.callCount(), 1);
    assertCalledWith(callback, START);
  });

  it('defaults the expected cycle time to now when omitted', () => {
    const callback = mock.fn(async () => {});
    everyMinute(callback);
    assertCalledWith(callback, START);
  });

  it('runs again one minute later', async () => {
    const callback = mock.fn(async () => {});
    everyMinute(callback, START);
    await settle();

    mock.timers.tick(ONE_MINUTE - 1);
    assert.strictEqual(callback.mock.callCount(), 1);

    mock.timers.tick(1);
    assert.strictEqual(callback.mock.callCount(), 2);
    assert.deepStrictEqual(callback.mock.calls.at(-1).arguments, [START + ONE_MINUTE]);
  });

  it('catches a rejected callback and still reschedules', async () => {
    const errorSpy = mock.method(log, 'error', () => {});
    const callback = mock.fn(async () => { throw new Error('boom'); });

    everyMinute(callback, START);
    await settle();
    assert.match(errorSpy.mock.calls[0].arguments.join(' '), /boom/);

    mock.timers.tick(ONE_MINUTE);
    assert.strictEqual(callback.mock.callCount(), 2);
  });

  it('skips past missed cycles when a run overruns its minute', async () => {
    const { promise: gate, resolve: release } = Promise.withResolvers();
    const callback = mock.fn(async () => {});
    callback.mock.mockImplementationOnce(() => gate);

    everyMinute(callback, START);

    // The first run takes 2.5 minutes, so the next one belongs at minute 3.
    mock.timers.tick(2.5 * ONE_MINUTE);
    release();
    await settle();

    mock.timers.tick(0.5 * ONE_MINUTE);
    assert.strictEqual(callback.mock.callCount(), 2);
    assert.deepStrictEqual(callback.mock.calls.at(-1).arguments, [START + 3 * ONE_MINUTE]);
  });
});
