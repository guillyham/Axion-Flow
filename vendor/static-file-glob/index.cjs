// Only @fastify/static's file-enumeration options are adapted; this is not a general glob replacement.
const files = require('fast-glob');
exports.glob = (pattern, options = {}) =>
  files(pattern, {
    cwd: options.cwd,
    absolute: options.absolute === true,
    followSymbolicLinks: options.follow === true,
    onlyFiles: options.nodir !== false,
    dot: options.dot === true,
    ignore: options.ignore ?? [],
  });
