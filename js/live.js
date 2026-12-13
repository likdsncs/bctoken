// live.js: the real chain. Reads through BCLens, writes through the visitor's wallet. No DOM.
// Nothing here runs unless config.js has the contract addresses.
import { CONFIG } from './config.js'

const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(a || '')
export const enabled = isAddr(CONFIG.token) && isAddr(CONFIG.mining) && isAddr(CONFIG.lens)
export const faucetEnabled = Boolean(CONFIG.faucetApi)
const ZERO = '0x0000000000000000000000000000000000000000'
const POLL_MS = 15_000

let V, pub, abis, chain
let provider = null
let account = null
let snap = null
let wbtc = null // { earned, pending } in WBTC, for the connected wallet
let distributor = null
let lastError = ''
const subs = new Set()
const emit = () => subs.forEach((f) => { try { f() } catch { /* a painter must never stop the data */ } })

export const onChange = (f) => { subs.add(f); return () => subs.delete(f) }
export const state = () => ({ account, snap, wbtc, market, error: lastError, ready: Boolean(pub) })
let market = null // { btcUsd, priceWbtc, priceUsd, mcapUsd, liqUsd, holders, paidWbtc }
let token0 = null
async function readMarket() {
  if (!CONFIG.pair || !CONFIG.btcUsdFeed) return
  try {
    distributor ||= await pub.readContract({ address: CONFIG.token, abi: abis.token, functionName: 'distributor' })
    token0 ||= await pub.readContract({ address: CONFIG.pair, abi: abis.pair, functionName: 'token0' })
    const [res, feed, holders, paid] = await Promise.all([
      pub.readContract({ address: CONFIG.pair, abi: abis.pair, functionName: 'getReserves' }),
      pub.readContract({ address: CONFIG.btcUsdFeed, abi: abis.feed, functionName: 'latestRoundData' }),
      pub.readContract({ address: distributor, abi: abis.dist, functionName: 'holderCount' }),
      pub.readContract({ address: distributor, abi: abis.dist, functionName: 'totalDistributed' }),
    ])
    const bcIs0 = token0.toLowerCase() === CONFIG.token.toLowerCase()
    const rBC = Number(V.formatUnits(bcIs0 ? res[0] : res[1], 18)), rBTC = Number(V.formatUnits(bcIs0 ? res[1] : res[0], 8))
    const btcUsd = Number(V.formatUnits(feed[1], 8))
    if (!(rBC > 0) || !(btcUsd > 0)) return
    const priceWbtc = rBTC / rBC
    market = { btcUsd, priceWbtc, priceUsd: priceWbtc * btcUsd, mcapUsd: priceWbtc * btcUsd * 21_000_000, liqUsd: rBTC * btcUsd * 2, holders: Number(holders), paidWbtc: Number(V.formatUnits(paid, 8)) }
  } catch (e) { console.warn('[bc] market read failed', e) }
}
export const short = (a) => (a ? `${a.slice(0, 6)}...${a.slice(-4)}` : '')
export const txUrl = (hash) => `${CONFIG.explorer}/tx/${hash}`

async function load() {
  if (pub) return
  V = await import('./vendor/viem.js')
  chain = {
    id: CONFIG.chainId,
    name: CONFIG.chainName,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: CONFIG.rpc } },
  }
  abis = {
    lens: V.parseAbi([
      'struct RigView { uint256 tokenId; uint8 tier; uint16 hashrate; uint256 pending; }',
      'struct Snapshot { uint256 timestamp; uint256 startTime; uint256 eraLength; uint256 era; uint256 nextHalving; uint256 eraBudget; uint256 emissionPerDay; uint256 totalReserve; uint256 emitted; bool funded; uint256 totalHashrate; uint256 rigCount; uint256 maxRigs; uint256 released; uint256 nextRelease; uint256 maxPerWallet; uint256 totalBurnedForRigs; uint256 totalClaimed; uint256 unmined; uint256 bcTotalSupply; uint256[5] prices; uint16[5] hashrates; uint256 userBalance; uint256 userAllowance; uint256 userHashrate; uint256 userPending; uint256 userBought; RigView[] userRigs; }',
      'function snapshot(address m, address user) view returns (Snapshot)',
    ]),
    mining: V.parseAbi([
      'function buyRig(uint8 tier) returns (uint256)',
      'error SoldOut()',
      'error NotReleasedYet()',
      'error WalletLimit()',
      'function upgradeRig(uint256 tokenId, uint8 newTier)',
      'function claim(uint256 tokenId) returns (uint256)',
      'function claimMany(uint256[] tokenIds) returns (uint256)',
    ]),
    token: V.parseAbi([
      'function approve(address spender, uint256 amount) returns (bool)',
      'function distributor() view returns (address)',
      'function minHold() view returns (uint256)',
    ]),
    pair: V.parseAbi([
      'function getReserves() view returns (uint112 reserve0, uint112 reserve1, uint32 ts)',
      'function token0() view returns (address)',
    ]),
    feed: V.parseAbi(['function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)']),
    dist: V.parseAbi([
      'function holderCount() view returns (uint256)',
      'function totalDistributed() view returns (uint256)',
      'function pending(address) view returns (uint256)',
      'function shares(address) view returns (uint256 amount, uint256 mark, uint256 owedX, uint256 paid)',
    ]),
    events: V.parseAbi([
      'event Funded(address indexed from, uint256 amount)',
      'event Started(uint256 startTime)',
      'event RigBought(address indexed buyer, uint256 indexed tokenId, uint8 tier, uint256 burned)',
      'event RigUpgraded(uint256 indexed tokenId, uint8 fromTier, uint8 toTier, uint256 burned)',
      'event Claimed(uint256 indexed tokenId, address indexed to, uint256 amount)',
      'event UnminedBurned(uint256 amount)',
    ]),
  }
  pub = V.createPublicClient({ chain, transport: V.fallback(CONFIG.rpc.map((u) => V.http(u))) })
}

const bc = (x) => Number(V.formatUnits(x, 18))

export async function refresh() {
  await load()
  if (!enabled) { emit(); return }
  try {
    const s = await pub.readContract({ address: CONFIG.lens, abi: abis.lens, functionName: 'snapshot', args: [CONFIG.mining, account || ZERO] })
    snap = {
      now: Number(s.timestamp), fetchedAt: Date.now(),
      startTime: Number(s.startTime), eraLength: Number(s.eraLength), era: Number(s.era), nextHalving: Number(s.nextHalving),
      emissionPerDay: bc(s.emissionPerDay), totalReserve: bc(s.totalReserve), emitted: bc(s.emitted), funded: s.funded,
      totalHashrate: Number(s.totalHashrate), rigCount: Number(s.rigCount), maxRigs: Number(s.maxRigs),
      released: Number(s.released), nextRelease: Number(s.nextRelease), maxPerWallet: Number(s.maxPerWallet), userBought: Number(s.userBought),
      burned: bc(s.totalBurnedForRigs), claimed: bc(s.totalClaimed),
      prices: s.prices.map(bc), pricesRaw: [...s.prices], hashrates: s.hashrates.map(Number),
      balance: bc(s.userBalance), balanceRaw: s.userBalance, allowanceRaw: s.userAllowance,
      userHashrate: Number(s.userHashrate), userPending: bc(s.userPending),
      rigs: s.userRigs.map((r) => ({ id: r.tokenId, tier: Number(r.tier), hashrate: Number(r.hashrate), pending: bc(r.pending) })),
    }
    lastError = ''
    if (account) {
      try {
        distributor ||= await pub.readContract({ address: CONFIG.token, abi: abis.token, functionName: 'distributor' })
        const [owed, share] = await Promise.all([
          pub.readContract({ address: distributor, abi: abis.dist, functionName: 'pending', args: [account] }),
          pub.readContract({ address: distributor, abi: abis.dist, functionName: 'shares', args: [account] }),
        ])
        wbtc = { pending: Number(V.formatUnits(owed, 8)), earned: Number(V.formatUnits(share[3] + owed, 8)) }
      } catch { wbtc = null }
    } else wbtc = null
  } catch (e) {
    lastError = 'The network could not be reached. Retrying.'
    console.warn('[bc] snapshot failed', e)
  }
  await readMarket()
  emit()
  // history scan in the background; repaints again when new events arrive
  if (enabled && CONFIG.deployBlock) {
    const had = chain_.list.length
    loadHistory().then(() => { if (chain_.list.length !== had) emit() })
  }
}

let timer
export async function start() {
  if (!enabled && !faucetEnabled) return
  await refresh()
  clearInterval(timer)
  if (enabled) timer = setInterval(() => { if (!document.hidden) refresh() }, POLL_MS)
  // a wallet that was connected before stays connected
  const eth = injected()
  if (eth) {
    try { const [a] = await eth.request({ method: 'eth_accounts' }); if (a) await adopt(eth, a) } catch { /* not connected yet */ }
  }
}

// ---------- wallet ----------
// Every wallet installed in the browser announces itself (EIP-6963): Rabby, MetaMask, Trust, Coinbase, OKX...
const found = [] // { info, provider }
if (typeof window !== 'undefined') {
  window.addEventListener('eip6963:announceProvider', (e) => {
    const d = e.detail
    if (d?.provider && !found.some((f) => f.provider === d.provider)) found.push({ info: d.info || {}, provider: d.provider })
  })
  window.dispatchEvent(new Event('eip6963:requestProvider'))
}
const PICK = 'bc-wallet'
const remembered = () => { try { return localStorage.getItem(PICK) } catch { return null } }
const legacyName = (p) => (p.isRabby ? 'Rabby' : p.isTrust || p.isTrustWallet ? 'Trust Wallet' : p.isCoinbaseWallet ? 'Coinbase Wallet' : p.isOkxWallet ? 'OKX Wallet' : p.isMetaMask ? 'MetaMask' : 'Browser wallet')
/** The wallets this browser offers, each { name, icon, rdns, provider }. */
export function wallets() {
  const list = found.map((f) => ({ name: f.info.name || 'Browser wallet', icon: f.info.icon || '', rdns: f.info.rdns || f.info.name || '', provider: f.provider }))
  const w = typeof window !== 'undefined' ? window.ethereum : null
  if (w && !list.some((x) => x.provider === w)) list.push({ name: legacyName(w), icon: '', rdns: 'injected', provider: w })
  return list
}
const injected = () => {
  const ws = wallets(), r = remembered()
  return (r && ws.find((x) => x.rdns === r)?.provider) || (typeof window !== 'undefined' && window.ethereum) || ws[0]?.provider || null
}

async function adopt(eth, a) {
  if (provider !== eth) {
    provider = eth
    eth.on?.('accountsChanged', (list) => { account = list[0] || null; refresh() })
    eth.on?.('chainChanged', () => refresh())
  }
  account = a
  await refresh()
}

/** Connect a wallet: the one picked from wallets(), or the browser's default. */
export async function connect(chosen) {
  await load()
  const eth = chosen?.provider || injected()
  if (!eth) {
    const e = new Error('No wallet found in this browser. Tap Phone wallet to open bctoken.org in your wallet app, or install Rabby or MetaMask.')
    e.code = 'no-wallet'
    throw e
  }
  const [a] = await eth.request({ method: 'eth_requestAccounts' })
  if (!a) throw new Error('No account was selected.')
  if (chosen?.rdns) { try { localStorage.setItem(PICK, chosen.rdns) } catch { /* private mode */ } }
  await adopt(eth, a)
  return a
}

// WalletConnect: a QR code any phone wallet can scan. The library loads only when this runs.
let wcProvider = null
export async function connectQR() {
  await load()
  if (!CONFIG.walletConnectProjectId) throw new Error('QR connect is not set up on this site.')
  if (!wcProvider) {
    const { EthereumProvider } = await import('./vendor/walletconnect.js')
    wcProvider = await EthereumProvider.init({
      projectId: CONFIG.walletConnectProjectId,
      chains: [CONFIG.chainId],
      showQrModal: true,
      rpcMap: { [CONFIG.chainId]: CONFIG.rpc[0] },
      metadata: { name: 'BC Core', description: '$BC mining client', url: location.origin, icons: [] },
    })
    wcProvider.on('disconnect', () => { if (provider === wcProvider) { account = null; refresh() } })
  }
  await wcProvider.connect()
  const a = wcProvider.accounts?.[0]
  if (!a) throw new Error('No account was selected.')
  await adopt(wcProvider, a)
  return a
}

async function onRightChain() {
  const hex = '0x' + CONFIG.chainId.toString(16)
  const current = await provider.request({ method: 'eth_chainId' })
  if (current?.toLowerCase() === hex) return
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hex }] })
  } catch {
    throw new Error(`Switch your wallet to ${CONFIG.chainName} and try again.`)
  }
}

async function send(address, abi, functionName, args, note) {
  if (!account) await connect()
  await onRightChain()
  const wallet = V.createWalletClient({ account, chain, transport: V.custom(provider) })
  note?.('Confirm in your wallet...')
  let hash
  try {
    hash = await wallet.writeContract({ address, abi, functionName, args })
  } catch (e) {
    throw new Error(/reject|denied|cancel/i.test(e?.shortMessage || e?.message || '') ? 'Cancelled in the wallet.' : (e?.shortMessage || 'The transaction could not be sent.'))
  }
  note?.('Waiting for confirmation...', hash)
  const receipt = await pub.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error('The transaction failed on-chain.')
  return hash
}

// Burning needs an allowance for the exact amount first. Two wallet prompts the first time.
async function burnVia(amountRaw, functionName, args, note) {
  await refresh()
  if (snap.balanceRaw < amountRaw) throw new Error(`Not enough $BC: this needs ${bc(amountRaw).toLocaleString('en-US')} BC and the wallet holds ${snap.balance.toLocaleString('en-US', { maximumFractionDigits: 2 })} BC.`)
  if (snap.allowanceRaw < amountRaw) {
    await send(CONFIG.token, abis.token, 'approve', [CONFIG.mining, amountRaw], (t, h) => note?.(`Step 1 of 2, approve: ${t}`, h))
  }
  const hash = await send(CONFIG.mining, abis.mining, functionName, args, (t, h) => note?.(`Burn: ${t}`, h))
  await refresh()
  return hash
}

export async function buyRig(tier, note) {
  if (!account) await connect()
  if (snap.rigCount >= snap.maxRigs) throw new Error(`All ${snap.maxRigs} rigs have been sold. Rigs can still be bought from other miners.`)
  if (snap.rigCount >= snap.released) throw new Error(`Every rig released so far is taken. The next ${snap.maxRigs - snap.released < 30 ? snap.maxRigs - snap.released : 30} open ${snap.nextRelease ? `at ${new Date(snap.nextRelease * 1000).toUTCString().slice(17, 22)} UTC` : 'one day after mining starts'}.`)
  if (snap.userBought >= snap.maxPerWallet) throw new Error(`This wallet has bought its ${snap.maxPerWallet} rigs, the most one wallet can buy. Upgrades are still open.`)
  return burnVia(snap.pricesRaw[tier], 'buyRig', [tier], note)
}

export async function upgradeRig(id, newTier, note) {
  if (!account) await connect()
  const rig = snap.rigs.find((r) => r.id === id)
  if (!rig || newTier <= rig.tier) throw new Error('Pick a higher level than the rig has now.')
  return burnVia(snap.pricesRaw[newTier] - snap.pricesRaw[rig.tier], 'upgradeRig', [id, newTier], note)
}

export async function claim(id, note) {
  const hash = await send(CONFIG.mining, abis.mining, 'claim', [id], note)
  await refresh()
  return hash
}

export async function claimAll(note) {
  const ids = snap.rigs.filter((r) => r.pending > 0).map((r) => r.id)
  if (!ids.length) throw new Error('Nothing to claim yet.')
  const hash = ids.length === 1 ? await send(CONFIG.mining, abis.mining, 'claim', [ids[0]], note) : await send(CONFIG.mining, abis.mining, 'claimMany', [ids], note)
  await refresh()
  return hash
}

// ---------- chain history (passport, explorer, hashrate graph, console) ----------
const HASHRATES = [100, 125, 150, 175, 200]
const chain_ = { list: [], scannedTo: 0n, stamps: null } // list: newest first, each { type, tx, block, ts, text, day, args }
export const history = () => chain_
const tsCache = new Map()

async function blockTs(bn) {
  if (tsCache.has(bn)) return tsCache.get(bn)
  let t
  try { t = Number((await pub.getBlock({ blockNumber: bn })).timestamp) } catch { t = Math.floor(Date.now() / 1000) }
  tsCache.set(bn, t)
  return t
}

const evText = (e) => {
  const a = e.args
  switch (e.eventName) {
    case 'Funded': return `Reserve funded: ${num0(a.amount)} BC moved into the mining contract`
    case 'Started': return 'Mining switched on. Era 1 begins.'
    case 'RigBought': return `Rig #${a.tokenId} bought by ${shortA(a.buyer)}: ${num0(a.burned)} BC burned`
    case 'RigUpgraded': return `Rig #${a.tokenId} upgraded to level ${a.toTier + 1}: ${num0(a.burned)} BC burned`
    case 'Claimed': return `Rig #${a.tokenId} paid ${num0(a.amount)} BC to ${shortA(a.to)}`
    case 'UnminedBurned': return `${num0(a.amount)} BC of unmined coins burned`
    default: return e.eventName
  }
}
const num0 = (x) => Math.floor(bc(x)).toLocaleString('en-US')
const shortA = (a) => `${a.slice(0, 6)}...${a.slice(-4)}`

/// Pulls new events since the last scan. Cheap after the first call. One scan at a time.
let scanning = false
export async function loadHistory() {
  if (!enabled || !CONFIG.deployBlock || scanning) return chain_
  scanning = true
  try {
    await load()
    const latest = await pub.getBlockNumber()
    let from = chain_.scannedTo === 0n ? BigInt(CONFIG.deployBlock) : chain_.scannedTo + 1n
    if (from > latest) return chain_
    const fresh = []
    while (from <= latest) { // public RPCs cap getLogs ranges, so walk in windows
      const to = from + 49_999n > latest ? latest : from + 49_999n
      fresh.push(...await pub.getLogs({ address: CONFIG.mining, events: abis.events, fromBlock: from, toBlock: to }))
      from = to + 1n
    }
    await Promise.all([...new Set(fresh.map((e) => e.blockNumber))].map(blockTs))
    for (const e of fresh) {
      chain_.list.unshift({ type: e.eventName, tx: e.transactionHash, block: e.blockNumber, ts: tsCache.get(e.blockNumber), text: evText(e), args: e.args })
    }
    if (chain_.list.length > 400) chain_.list.length = 400
    chain_.scannedTo = latest
  } catch (e) { console.warn('[bc] history scan failed', e) } finally { scanning = false }
  return chain_
}

/// Day number (1 block = 1 day in the client) of a unix timestamp, from the real season clock.
export const dayOf = (ts) => {
  if (!snap?.startTime) return 0
  return Math.min(147, Math.max(0, Math.floor((ts - snap.startTime) / (snap.eraLength / 21)) + 1))
}

/// How the network looked on a given day: rigs online and total hashrate, replayed from events.
export function networkAt(day) {
  if (!snap?.startTime) return null
  let rigs = 0, hash = 0
  for (let i = chain_.list.length - 1; i >= 0; i--) {
    const e = chain_.list[i]
    if (e.type !== 'RigBought' && e.type !== 'RigUpgraded') continue
    if (dayOf(e.ts) > day) break
    if (e.type === 'RigBought') { rigs += 1; hash += HASHRATES[e.args.tier] }
    else hash += HASHRATES[e.args.toTier] - HASHRATES[e.args.fromTier]
  }
  return { rigs, hash }
}

/// The connected wallet's mining story, for the passport: first day, days mined, claims, BC claimed.
export function minerStory() {
  if (!account) return null
  const acct = account.toLowerCase()
  const mine = (e) => (e.type === 'RigBought' && e.args.buyer.toLowerCase() === acct) || (e.type === 'Claimed' && e.args.to.toLowerCase() === acct)
  let firstTs = 0, claims = 0, claimed = 0
  for (const e of chain_.list) {
    if (!mine(e)) continue
    firstTs = e.ts
    if (e.type === 'Claimed') { claims += 1; claimed += bc(e.args.amount) }
  }
  if (!firstTs && !(snap?.rigs.length)) return null
  const today = dayOf(snap?.now ?? Math.floor(Date.now() / 1000))
  const daysMined = firstTs ? Math.min(147, today - dayOf(firstTs) + 1) : 0
  return { firstDay: firstTs ? dayOf(firstTs) : today, daysMined, claims, claimed }
}

/// Real transactions that fall on a given day, newest first.
export const dayEvents = (day) => chain_.list.filter((e) => dayOf(e.ts) === day)

// ---------- faucet backend ----------
export const faucetMessage = (address, issuedAt) => `BC Faucet\nClaim 1 BC to ${address.toLowerCase()}\nIssued: ${issuedAt}`

export async function faucetStatus() {
  const r = await fetch(`${CONFIG.faucetApi}/status${account ? `?address=${account}` : ''}`)
  if (!r.ok) throw new Error('The faucet could not be reached.')
  return r.json()
}

/// A fresh captcha: { id, image (SVG), salt, bits, expiresAt }.
export async function faucetCaptcha() {
  const r = await fetch(`${CONFIG.faucetApi}/captcha`, { cache: 'no-store' })
  if (!r.ok) throw new Error('The faucet could not be reached.')
  return r.json()
}

/// captcha = { id, answer, nonce }
export async function faucetClaim(captcha) {
  if (!account) await connect()
  const issuedAt = new Date().toISOString()
  let signature
  try {
    signature = await provider.request({ method: 'personal_sign', params: [toHex(faucetMessage(account, issuedAt)), account] })
  } catch {
    throw Object.assign(new Error('Cancelled in the wallet.'), { code: 'cancelled' })
  }
  const r = await fetch(`${CONFIG.faucetApi}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ address: account, issuedAt, signature, captcha }) })
  const body = await r.json().catch(() => ({}))
  if (!r.ok || !body.ok) throw Object.assign(new Error(body.message || 'The faucet rejected the claim.'), { code: body.code, retryAt: body.retryAt })
  return body
}
const toHex = (s) => '0x' + [...new TextEncoder().encode(s)].map((b) => b.toString(16).padStart(2, '0')).join('')
