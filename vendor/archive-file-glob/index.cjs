// Stands in for glob 7 under archiver-utils (exceljs > archiver), which only ever calls
// `glob.sync(pattern, options)`, from `file.expand`. exceljs builds its .xlsx files from buffers
// and never reaches it; this adapts that one call to fast-glob so the old glob, with its open
// advisory, is not installed. It is not a general glob replacement.
const files = require('fast-glob');

exports.sync = (pattern, options = {}) =>
  files.sync(pattern, {
    cwd: options.cwd,
    absolute: options.absolute === true,
    followSymbolicLinks: options.follow === true,
    // glob lists directories too unless `nodir` is set.
    onlyFiles: options.nodir === true,
    dot: options.dot === true,
    ignore: options.ignore ?? [],
  });
