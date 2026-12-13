// chain.js - the plan's numbers and the testnet clock. Pure functions, no DOM.

export const ERAS = [
  { n: 'I', name: 'Genesis' },
  { n: 'II', name: 'The Faucet' },
  { n: 'III', name: 'Pizza Day' },
  { n: 'IV', name: 'GPU Revolution' },
  { n: 'V', name: 'Industrial Mining' },
  { n: 'VI', name: 'Digital Gold' },
  { n: 'VII', name: 'Satoshi Era' },
]

export const PLAN = {
  blockReward: 50,
  faucetReward: 5,
  blocksPerDay: 144,
  daysPerEra: 21,
  dailyClaims: 500,
  reserve: { mining: 840_000, faucet: 105_000, community: 105_000 },
}

// Rigs are bought by burning BC. Prices are fixed forever and match BCMining.sol.
export const HARDWARE = [
  { name: 'CPU Miner', short: 'CPU', power: 1, price: 2100 },
  { name: 'GPU Miner', short: 'GPU', power: 1.25, price: 2520 },
  { name: 'FPGA Miner', short: 'FPGA', power: 1.5, price: 2940 },
  { name: 'ASIC Miner', short: 'ASIC', power: 1.75, price: 3360 },
  { name: 'Mining Farm', short: 'Farm', power: 2, price: 3780 },
]

// The on-chain mining model: 5% of supply, half of what is left every 21 days, 210 rigs at most.
// 500 blocks of 50 BC a day for 21 days is exactly half the reserve.
export const MINING = { supply: 21_000_000, reserve: 1_050_000, blocksPerDay: 500, maxRigs: 210, avgPower: 1.6, starter: 5000 }
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD'
export const dayReward = (era) => blockReward(era) * MINING.blocksPerDay
export const upgradeCost = (from, to) => HARDWARE[to].price - (from >= 0 ? HARDWARE[from].price : 0)

export const STAMPS = [1, 7, 21, 84, 100, 126]

export const blockReward = (era) => (era < ERAS.length ? PLAN.blockReward / 2 ** era : 0)
// Faucet: 1 BC per person per day, and one claim per hour across the whole network (24 BC a day at most).
export const FAUCET = { amount: 1, perDay: 24 }
export const faucetReward = (era) => (era < ERAS.length ? FAUCET.amount : 0)

export function seasonTotals() {
  const blocksPerEra = MINING.blocksPerDay * PLAN.daysPerEra
  const eras = ERAS.map((_, e) => ({ mining: blocksPerEra * blockReward(e) }))
  const mining = eras.reduce((s, e) => s + e.mining, 0)
  return { eras, mining, remaining: MINING.reserve - mining, blocks: blocksPerEra * ERAS.length }
}

// plan §4.4: R_i = B × H_i / H_network, with every other miner at `avgOthers` power
export const shareOf = (power, miners, avgOthers = MINING.avgPower) => power / ((miners - 1) * avgOthers + power)

// Testnet: the 147-day season compressed. One block every 4 s, a halving every 21 blocks,
// 147 blocks in all, so block n of the testnet sits on day n of the mainnet season.
// A new visitor joins at block 18, late in the Genesis era: the first halving lands ~12 s in.
export const TESTNET = { blockMs: 4000, eraBlocks: 21, seasonBlocks: 147, virtualBlockMin: 10, joinAt: 18 }
export const eraOf = (h) => Math.min(ERAS.length, Math.floor(h / TESTNET.eraBlocks))
export const nextHalvingAt = (h) => Math.min(TESTNET.seasonBlocks, (Math.floor(h / TESTNET.eraBlocks) + 1) * TESTNET.eraBlocks)

// A deterministic little network, so every visitor's testnet looks alive and replays the same way.
const mix = (n) => {
  let x = (n + 0x9e3779b9) | 0
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b)
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35)
  return (x ^ (x >>> 16)) >>> 0
}
// rigs online on the testnet network: between 108 and 192 of the 210 that can exist
export const minersAt = (h) => 150 + Math.round(28 * Math.sin(h * 0.61) + 14 * Math.sin(h * 0.17 + 1))
export const connectionsAt = (h) => 3 + (mix(h) % 6)
export function blockHash(h) {
  const hex = Array.from({ length: 7 }, (_, i) => mix(h * 31 + i).toString(16).padStart(8, '0')).join('')
  return '00000000' + hex
}

// Virtual clock: testnet block 0 is the real genesis block, 03/01/2009 18:15:05 UTC, and every
// testnet block is ten virtual minutes later.
export const GENESIS_2009 = Date.UTC(2009, 0, 3, 18, 15, 5)
export const virtualTime = (testnetMs) => GENESIS_2009 + testnetMs * ((TESTNET.virtualBlockMin * 60_000) / TESTNET.blockMs)

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function newAddress(rand = Math.random) {
  return '1BC' + Array.from({ length: 31 }, () => B58[Math.floor(rand() * 58)]).join('')
}
export const isAddress = (s) => /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/.test(String(s).trim())
export const memberNo = (address) => '#' + String(mix([...address].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7)) % 1_000_000).padStart(6, '0')

// Formatting
export const num = (v, max = 6) => v.toLocaleString('en-US', { maximumFractionDigits: max })
export const money = (v) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const pad = (n) => String(n).padStart(2, '0')
export function stamp(ms) {
  const d = new Date(ms)
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
}
export const clockTime = (ms) => { const d = new Date(ms); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` }
export function confirmations(conf) {
  return conf < 6 ? `${conf}/unconfirmed` : `${conf} blocks`
}
