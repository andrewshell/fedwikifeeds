const log = require('./log');
const oneMinuteMs = 60000;

function everyMinute(callback, expectedCycleTime) {
  if (undefined === expectedCycleTime) {
    expectedCycleTime = Date.now();
  }

  callback(expectedCycleTime).catch((err) => {
    log.error('every-minute', 'caught: %s', err.stack);
  }).finally(() => {
    do {
      expectedCycleTime += oneMinuteMs;
    } while (expectedCycleTime <= Date.now());

    // function calls itself after delay of adjustedInterval
    setTimeout(everyMinute.bind(null, callback, expectedCycleTime), expectedCycleTime - Date.now());
  });
}

module.exports = everyMinute;
