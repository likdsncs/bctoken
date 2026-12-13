# $BC Faucet (https://bctoken.org/faucet) — anti-bot bypass review

Scope: the live faucet backend (`CONFIG.faucetApi = '/faucet'`, endpoints `/status`,
`/captcha`, `/claim`) and the client code in `js/live.js`, `js/live-ui.js`, `js/pow.js`.
Method: read-only HTTP requests + offline analysis of downloaded captchas.
**No claim was submitted and no hourly coin was consumed.**

## Intended protection

The faucet hands out 1 $BC per wallet per day, one coin per hour network-wide
(`index.html:457`). Two human-proof gates are supposed to stop scripts:

1. a server-drawn "verification picture with five characters" (SVG captcha), and
2. a SHA-256 proof-of-work the browser must grind before claiming
   (`js/pow.js`, started on focus in `js/live-ui.js:279`).

Both gates are satisfied without a browser, so claims can be fully automated.

---

## F1 — The captcha is vector text: machine-readable, no OCR needed  (High)

`GET /faucet/captcha` returns JSON `{id, image, salt, bits, expiresAt}` where `image`
is **raw SVG markup**, not a rasterised bitmap (`js/live.js:402-408`). The answer is
therefore present as exact polyline coordinates that a script parses directly; the
visual obfuscation never exists for the attacker, only for the human.

Observed generator structure (samples saved as `cap1..3.json` plus live fetches):

| element | how to filter it out programmatically |
|---|---|
| wavy interference lines | carry an `opacity=".6"` attribute and use cubic Bézier `C` commands |
| dot noise | `<rect width="1.5" height="1.5">` |
| random scribbles | single-segment (`M…L…`) strokes, thin `stroke-width` |
| **the 5 glyphs** | multi-segment `L`-only polylines, thick stroke, one per column band |

Live evidence — glyph strokes fall into five predictable x-bands (~28 px pitch over a
168×46 canvas), each with 2–11 line segments and its own colour from a fixed palette
(`#1F4F2A #23235F #4A2A6A #5F2323`):

```
sample0: paths=16 opacity-noise=3 polyline-glyphs=13
   x[ 11.2- 25.4] y[ 14.3- 35.0] segs=4     <- char slot 1
   x[ 70.8- 86.7] y[ 13.1- 24.3] segs=5  \
   x[ 76.5- 90.1] y[ 23.5- 32.7] segs=5   } char slot 3 (multi-stroke glyph)
   x[102.5-118.9] y[  7.8- 34.0] segs=6     <- char slot 4
   x[134.7-150.1] y[ 15.2- 32.6] segs=1  \
   x[137.0-147.3] y[ 14.2- 34.0] segs=1   } char slot 5
```

Recovering the *characters* is a small geometric problem (cluster strokes into the five
slots, normalise the point list, nearest-neighbour against ~32 hand-written 5×7 stroke
templates — see `read_captcha()` in `faucet_poc.py`), or trivially a few hundred lines of
training data rendered locally from the same SVG. Because the alphabet is unambiguous
(`ABCDEFGHJKLMNPQRSTUVWXYZ23456789`) and there are only 5 characters, even a partial
solver plus a retry loop breaks this gate; nothing about it resists automation.

**Why it matters:** the captcha is the primary "are you a human" control. It costs the
operator nothing to defeat once the payload is text, and it also renders identically for
every visitor, so an attacker can build a decoder offline against their own fetches.

## F2 — Proof-of-work parameters are handed to the client → milliseconds, not work  (Medium)

`salt` and `bits` arrive in the same JSON response (`cap1.json`: `"salt":"46c0019a…","bits":"18"`).
`bits=18` means ~2^18 ≈ 260k SHA-256 evaluations. Measured offline with plain Python
(no GPU, no optimisation):

```
PoW bits=18 nonce=13620   time=0.014s
PoW bits=18 nonce=96837   time=0.099s
PoW bits=18 nonce=412301  time=0.459s
```

The PoW adds **zero** friction to a bot — it is a fraction of a second of CPU per claim,
and it is only "work" because the honest browser does it on the main thread
(`solvePow` slices of 4000 hashes, `js/pow.js:53`). Since the difficulty is client-supplied
per challenge, raising it would hurt real users first; lowering/raising is also invisible to
the client contract, so there is no cheap way to tune it for bots only.

## F3 — Hour-slot state leaks before authentication → bots don't need a browser open  (Medium)

`GET /faucet/status` needs no session, no captcha and no signature, and returns the exact
race clock (`js/live.js:396`):

```json
{"open":true,"dryRun":false,"perDay":24,"amount":1,"claimsToday":6,
 "slotFree":false,"nextSlotAt":1797141600000,"remaining":3493}
```

Confirmed by direct request. A bot therefore sleeps until `nextSlotAt`, wakes at the top of
the hour and fires — it never has to keep a page open, which was the implicit cost the
hourly design relies on.

Order-of-checks makes the leak worse: `/faucet/claim` reports the *hour* status before it
validates the captcha or the wallet signature. With a fresh `issuedAt`, a syntactically
valid address and a garbage 65-byte signature and a bogus captcha id, the server answered:

```
POST /faucet/claim {"address":"0x1111…","issuedAt":"<now>","signature":"0x1111…"}
 -> 429 {"ok":false,"code":"hour-taken","retryAt":1797141600000}
POST /faucet/claim {… , "captcha":{"id":"0000…","answer":"AAAAA","nonce":0}}
 -> 429 {"ok":false,"code":"hour-taken","retryAt":1797141600000}
```

So `retryAt` (an exact millisecond timestamp) is returned to unauthenticated callers who
present invalid credentials. Cheap fix: verify signature + captcha first, and return a
generic message plus a rounded retry time.

## F4 — No rate limiting, no CSP, no robots.txt on the faucet endpoints  (Low/Medium)

Ten parallel `GET /faucet/captcha` requests all returned `200` — captcha minting is
unbounded, so an attacker can pre-generate challenges (each valid ~9 min,
`js/live-ui.js:285`) and burn them later. `GET /faucet/status?address=0x…` discloses per-wallet
eligibility (`"wallet":{"nextClaimAt":0}`) with no auth, enabling target enumeration.
Site responses contain no `Content-Security-Policy` header, and `/robots.txt` returns 404.

---

## End-to-end automation shape (what a working bot looks like)

```
loop every hour at nextSlotAt - 2s:                 # F3 tells it exactly when
    c = GET /faucet/captcha                          # F4: unlimited, unauthenticated
    answer = decode_svg_glyphs(c.image)              # F1: parse <path> points
    nonce  = sha256_bruteforce(c.salt, c.bits)       # F2: ~0.05 s
    msg    = "BC Faucet\nClaim 1 BC to 0x…\nIssued: …"   # js/live.js:394
    sig    = wallet.personal_sign(msg)               # the ONLY real-world requirement
    POST /faucet/claim {address, issuedAt, sig, {id, answer, nonce}}
```

The only step that cannot be scripted away is `personal_sign`, i.e. the attacker needs a
wallet key — but keys are disposable and free to generate, and the site's own limits are
per-wallet (`perDay: 24`, `wallet.nextClaimAt`), so an attacker with N keys controls N slots.
With the hourly coin being network-wide, the practical impact is that the faucet's distribution
is captured by whoever's script runs first at the top of each hour rather than by real visitors.

## Recommendations (highest value first)

1. **Replace the self-made captcha** with an established human check (hCaptcha/Turnstile
   Cloudflare, or Attestable CAPTCHA) validated **server-side**; if the SVG captcha stays,
   serve it as a rasterised PNG generated server-side with the vector source discarded, and
   add per-IP issue limits.
2. **Verify everything before leaking state**: order in `/claim` should be
   signature → captcha+nonce → freshness → wallet cooldown → hour slot, and errors returned
   to unauthenticated callers should not include precise `retryAt` timestamps.
3. **Do the PoW server-side or drop it**: issue the salt inside a signed, single-use token
   bound to the captcha id and IP, and validate the nonce server-side with a difficulty that
   costs a browser ~1 s but a bot farm more; better, replace it with the provider's managed
   challenge from (1).
4. **Bind the challenge to context**: tie `id` to IP + User-Agent + a short TTL, single-use,
   and reject claims that arrive faster than a human could type 5 characters (timing signal).
5. **Rate-limit `/faucet/captcha` and `/faucet/status`** per IP (e.g. token bucket), add
   `Content-Security-Policy`, and consider a privacy-preserving per-person limit instead of a
   per-wallet one (proof-of-personhood), since per-wallet limits do not survive free key creation.

## Reproduce

```bash
python3 faucet_poc.py --samples 5          # decodes captchas + solves PoW, stops before /claim
python3 faucet_poc.py --watch              # polls /faucet/status until slotFree=true (F3)
curl https://bctoken.org/faucet/status      # the leaked race clock
```

`faucet_poc.py` deliberately refuses to sign (`--submit` exits early) so running it consumes
nothing and impersonates nobody.
