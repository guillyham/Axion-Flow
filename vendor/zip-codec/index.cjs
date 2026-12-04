// Our narrow JSZip raw-DEFLATE adapter uses MIT fflate without copying the original pako code.
const codec = require('fflate');
function streamClass(Codec) {
  return class {
    constructor(options = {}) {
      if (options.raw !== true) throw new Error('Only raw ZIP compression is supported');
      this.onData = () => {};
      const settings = options.level >= 0 ? { level: options.level } : {};
      this.stream = new Codec(settings, (data) => this.onData(data));
    }
    push(data, final) {
      this.stream.push(data instanceof Uint8Array ? data : Uint8Array.from(data), final === true);
    }
  };
}
exports.Deflate = streamClass(codec.Deflate);
exports.Inflate = streamClass(codec.Inflate);
