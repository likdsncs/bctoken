// Proof of work for the faucet captcha: find a nonce where SHA-256(`${salt}:${nonce}`) starts with `bits` zero bits.
// Plain JavaScript SHA-256 so it also runs on pages without crypto.subtle. Shared with the faucet's tests.
const K = new Uint32Array(64)
const IV = new Uint32Array(8)
{
  const primes = []
  for (let n = 2; primes.length < 64; n++) if (primes.every((p) => n % p)) primes.push(n)
  const frac = (x) => ((x - Math.floor(x)) * 2 ** 32) >>> 0
  primes.forEach((p, i) => { K[i] = frac(Math.cbrt(p)); if (i < 8) IV[i] = frac(Math.sqrt(p)) })
}
const W = new Uint32Array(64)
const enc = new TextEncoder()

/// The first 32 bits of SHA-256(str), as an unsigned number.
export function sha256First32(str) {
  const bytes = enc.encode(str)
  const len = bytes.length
  const words = new Uint32Array(((len + 9 + 63) >> 6) << 4)
  for (let i = 0; i < len; i++) words[i >> 2] |= bytes[i] << (24 - (i & 3) * 8)
  words[len >> 2] |= 0x80 << (24 - (len & 3) * 8)
  words[words.length - 1] = len * 8
  let [h0, h1, h2, h3, h4, h5, h6, h7] = IV
  for (let j = 0; j < words.length; j += 16) {
    for (let t = 0; t < 16; t++) W[t] = words[j + t]
    for (let t = 16; t < 64; t++) {
      const x = W[t - 15], y = W[t - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      W[t] = W[t - 16] + s0 + W[t - 7] + s1
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[t] + W[t]) | 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0
  }
  return h0 >>> 0
}

export const powOk = (salt, nonce, bits) => Math.clz32(sha256First32(`${salt}:${nonce}`)) >= bits

/// Searches in small slices so the page stays responsive. Resolves with the nonce.
export function solvePow(salt, bits, { slice = 4000 } = {}) {
  return new Promise((resolve) => {
    let nonce = 0
    const step = () => {
      const end = nonce + slice
      for (; nonce < end; nonce++) if (powOk(salt, nonce, bits)) return resolve(nonce)
      setTimeout(step, 0)
    }
    step()
  })
}
