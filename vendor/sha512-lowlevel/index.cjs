// Stands in for tweetnacl under bcrypt-pbkdf (ssh2's dependency for encrypted private keys).
// bcrypt-pbkdf uses one thing from tweetnacl, `lowlevel.crypto_hash`, which is plain SHA-512;
// tweetnacl itself is Unlicense, a licence this project does not approve. See the README, vendor/.
const { createHash } = require('node:crypto');

/** Writes the 64-byte SHA-512 of `message.subarray(0, length)` into `out`; 0 like tweetnacl. */
function crypto_hash(out, message, length) {
  const digest = createHash('sha512').update(message.subarray(0, length)).digest();
  out.set(digest);
  return 0;
}

module.exports = { lowlevel: { crypto_hash } };
