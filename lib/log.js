const { format } = require('util');

const LEVELS = ['info', 'notice', 'error', 'silent'];

const log = {
  level: process.env.NODE_ENV === 'production' ? 'notice' : 'info'
};

for (const level of ['info', 'notice', 'error']) {
  log[level] = (prefix, ...args) => {
    if (LEVELS.indexOf(level) < LEVELS.indexOf(log.level)) {
      return;
    }
    const head = `${level} ${prefix}`;
    // Prefix every line, so text from a request can't pass for a separate log entry.
    console.error(format(...args).split('\n').map((line) => `${head} ${line}`).join('\n'));
  };
}

module.exports = log;
