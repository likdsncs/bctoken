// wallet.js - the testnet wallet: one clock, one state, saved in localStorage. No DOM.
import { TESTNET, ERAS, HARDWARE, STAMPS, MINING, BURN_ADDRESS, eraOf, nextHalvingAt, dayReward, faucetReward, shareOf, minersAt, upgradeCost, newAddress } from './chain.js'

import { enabled as LIVE } from './live.js'

// Live (config.js has the contracts): the client's clock is the real season. One "block" of the client is one
// real day, block 0 is the mining start time, and nothing is simulated: balances and rigs come from the chain.
const KEY = LIVE ? 'bc-core.live.v1' : 'bc-core.testnet.v2'
const DAY_MS = 86_400_000
if (LIVE) TESTNET.blockMs = DAY_MS

const fresh = (keep = {}) => ({
  genesisAt: LIVE ? Date.now() : Date.now() - TESTNET.joinAt * TESTNET.blockMs, // real time of block 0 (live: replaced by the contract's start time)
  warp: 0, // ms added by "Skip to next halving"
  address: newAddress(),
  mining: false,
  rig: -1, // index into HARDWARE, -1 = no rig yet. Bought by burning BC.
  burned: 0, // BC this wallet has sent to the burn address
  sessions: 0, // testnet: one mined block counts as one daily session
  processed: LIVE ? 0 : TESTNET.joinAt, // last block already settled
  // newest first: { id, h, t, kind, desc, amt }. Every testnet wallet starts with test coins to try the Rig Shop.
  rows: LIVE ? [] : [{ id: 1, h: TESTNET.joinAt, t: TESTNET.joinAt * TESTNET.blockMs, kind: 'faucet', desc: `Testnet starter balance: ${MINING.starter.toLocaleString('en-US')} test BC to try the Rig Shop`, amt: MINING.starter }],
  lastClaimAt: 0,
  claims: 0,
  seq: 1,
  sound: false,
  tips: false,
  ...keep,
})

// The testnet only runs while the client is open: time spent closed or in a background tab is skipped.
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY))
    if (!saved || typeof saved.genesisAt !== 'number' || !Array.isArray(saved.rows)) return fresh()
    const s = { ...fresh(), ...saved }
    return s.lastSeen && !LIVE ? { ...s, warp: s.warp - Math.max(0, Date.now() - s.lastSeen) } : s
  } catch {
    return fresh()
  }
}

let state = load()
let pausedAt = 0
const save = () => {
  try { localStorage.setItem(KEY, JSON.stringify({ ...state, lastSeen: pausedAt || Date.now() })) } catch { /* private mode: the testnet simply doesn't persist */ }
}
const set = (patch) => { state = { ...state, ...patch }; save(); return state }

export const get = () => state
export const testnetNow = () => (pausedAt || Date.now()) - state.genesisAt + state.warp
export function pause() { if (!LIVE && !pausedAt) { pausedAt = Date.now(); save() } }
export function resume() { if (pausedAt) { const gap = Date.now() - pausedAt; pausedAt = 0; set({ warp: state.warp - gap }) } }
// A season that already ended starts over on the next visit (the hero would otherwise only say "complete").
export const restarted = !LIVE && Math.floor((Date.now() - state.genesisAt + state.warp) / TESTNET.blockMs) >= TESTNET.seasonBlocks
if (restarted) { state = fresh({ sound: state.sound, tips: state.tips }); save() }
export const height = () => Math.max(0, Math.min(TESTNET.seasonBlocks, Math.floor(testnetNow() / TESTNET.blockMs)))
// Day of the season counted from 1, as the mining contract counts it (block 0 is day 1).
export const dayNum = () => Math.min(TESTNET.seasonBlocks, height() + 1)
export const era = () => eraOf(height())
export const seasonOver = () => height() >= TESTNET.seasonBlocks
export const balance = () => state.rows.reduce((sum, r) => sum + r.amt, 0)
export const rig = () => (state.rig >= 0 ? HARDWARE[state.rig] : null)
export const msToNextHalving = () => nextHalvingAt(height()) * TESTNET.blockMs - testnetNow()

const row = (fields) => {
  const seq = state.seq + 1
  state = { ...state, seq }
  return { id: seq, h: height(), t: testnetNow(), ...fields }
}

// Settle every block up to "now". Returns what happened, so the UI can react once per batch.
export function tick() {
  const h = height()
  const out = { blocks: [], mined: [], unlocked: null, stamps: [], halving: null, seasonEnd: false }
  if (h <= state.processed) return out
  for (let b = state.processed + 1; b <= h; b++) {
    const e = eraOf(b)
    out.blocks.push(b)
    if (e >= ERAS.length) { out.seasonEnd = true; state = { ...state, processed: b, mining: false }; continue }
    if (state.mining && state.rig >= 0) {
      const kit = HARDWARE[state.rig]
      const share = shareOf(kit.power, minersAt(b))
      // one testnet block stands for one mainnet day: 500 blocks at the era's block reward
      const mined = { id: state.seq + 1, h: b, t: b * TESTNET.blockMs, kind: 'mined', desc: `Mined day ${b}: ${MINING.blocksPerDay} blocks, your share ${(share * 100).toFixed(3)}% (${kit.short} ${kit.power.toFixed(2)}×)`, amt: dayReward(e) * share }
      state = { ...state, seq: mined.id, sessions: state.sessions + 1, rows: [mined, ...state.rows] }
      out.mined.push(mined)
      if (STAMPS.includes(state.sessions)) out.stamps.push(state.sessions)
    }
    if (b % TESTNET.eraBlocks === 0) out.halving = { b, era: e }
    state = { ...state, processed: b }
  }
  save()
  return out
}

export function setMining(on) {
  if (on && seasonOver()) return false
  set({ mining: on })
  return true
}

// Rig Shop: burn BC for a rig, or burn the price difference to upgrade the one you have.
export function rigQuote(i) {
  const cost = upgradeCost(state.rig, i)
  if (i <= state.rig) return { cost: 0, error: 'owned' }
  if (balance() + 1e-9 < cost) return { cost, error: 'funds' }
  return { cost, error: null }
}
export function buyRig(i) {
  const q = rigQuote(i)
  if (q.error) return q
  const from = state.rig
  const kit = HARDWARE[i]
  const r = row({ kind: 'burn', desc: `Burned: ${from >= 0 ? `upgrade to ${kit.name}` : kit.name} ${kit.power.toFixed(2)}×, sent to ${BURN_ADDRESS.slice(0, 8)}...dEaD`, amt: -q.cost })
  set({ rows: [r, ...state.rows], rig: i, burned: state.burned + q.cost })
  return { ...q, from, kit }
}

export function skipToHalving() {
  if (LIVE || seasonOver()) return false
  set({ warp: state.warp + msToNextHalving() + 20 })
  return true
}

// Faucet: one claim per 24 real hours; the amount follows the current testnet era.
export function claimBlocker() {
  if (seasonOver()) return { reason: 'season' }
  const wait = state.lastClaimAt + DAY_MS - Date.now()
  return state.lastClaimAt && wait > 0 ? { reason: 'cooldown', wait } : null
}
export function claim() {
  const e = era()
  const r = row({ kind: 'faucet', desc: `From: $BC Faucet, 1 free coin, Era ${ERAS[e].n}`, amt: faucetReward(e) })
  set({ rows: [r, ...state.rows], lastClaimAt: Date.now(), claims: state.claims + 1 })
  return r
}
export const claimedToday = () => state.lastClaimAt && Date.now() - state.lastClaimAt < DAY_MS

export function send(to, label, amount) {
  const r = row({ kind: 'sent', desc: `To: ${label ? `${label} ${to}` : to}`, amt: -amount })
  set({ rows: [r, ...state.rows] })
  return r
}

export const newAddressNow = () => set({ address: newAddress() })
export const setPref = (patch) => set(patch)
export const reset = () => { state = fresh({ sound: state.sound, tips: state.tips }); save(); return state }

// ---------- live mode ----------
// Line the client's clock up with the mining contract: block 0 = start time, one block = one day.
export function syncLive(startMs, dayMs) {
  if (!LIVE) return false
  TESTNET.blockMs = dayMs
  if (state.genesisAt === startMs && state.warp === 0) return false
  state = { ...state, genesisAt: startMs, warp: 0, mining: false }
  state = { ...state, processed: height() }
  save()
  return true
}
// A line in All Transactions for something this browser really did on-chain.
export function log(kind, desc, amt) {
  const r = row({ kind, desc, amt })
  set({ rows: [r, ...state.rows].slice(0, 200) })
  return r
}
export const realTime = (t) => state.genesisAt + t
