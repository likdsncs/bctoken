// live-ui.js: paints the real chain into the client and runs the real actions.
// Only active when config.js has the contract addresses (and/or the faucet backend).
import * as W from './wallet.js'
import * as U from './ui.js'
import * as Live from './live.js'
import { CONFIG } from './config.js'
import { HARDWARE, ERAS, FAUCET, num, clockTime, memberNo, stamp } from './chain.js'
import { solvePow } from './pow.js'

const { $, $$, live, setText, balloon, blip, hooks } = U
const fmt = (v, d = 2) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d })
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const DAY_MS = 86_400_000
let goTo = () => {}
let openDlg = () => {}, closeDlg = () => {}
let busy = false
let faucet = null // last /status answer from the faucet backend
let shownEra = -1, shownStart = -1

// ---------- messages ----------
function say(text, cls = '', hash) {
  const m = live('lv-msg')[0]
  if (!m) return
  m.className = `msg ${cls}`
  m.innerHTML = esc(text) + (hash ? ` <a href="${esc(Live.txUrl(hash))}" target="_blank" rel="noopener">View transaction</a>` : '')
}
const note = (text, hash) => say(text, '', hash)

async function run(label, fn) {
  if (busy) return
  busy = true
  document.body.classList.add('is-busy')
  paint()
  try {
    await fn()
  } catch (e) {
    say(e?.message || `${label} did not go through.`, 'err')
    blip('error')
  } finally {
    busy = false
    document.body.classList.remove('is-busy')
    paint()
  }
}

// ---------- actions ----------
const connectWith = (w) => run('Connect', async () => {
  const a = await Live.connect(w)
  say(`Connected ${Live.short(a)}.`, 'ok')
  blip('click')
})
const safeIcon = (src) => (/^data:image\/(png|svg\+xml|jpeg|webp|gif)[;,]/i.test(src || '') ? src : '')
function showPicker(ws) {
  const list = $('#wallet-list')
  if (!list) return connectWith(ws[0])
  list.innerHTML = ws.map((w, i) => `<li><button class="btn wallet-pick" type="button" data-act="pick-wallet" data-i="${i}">${safeIcon(w.icon) ? `<img src="${esc(safeIcon(w.icon))}" alt="" width="20" height="20">` : '<svg aria-hidden="true"><use href="#i-coin"/></svg>'}<span>${esc(w.name)}</span></button></li>`).join('')
  openDlg('dlg-wallets')
}
export const liveActions = {
  // Browser wallets connect directly. Several installed: pick one. None: open the page inside a wallet app.
  connect: () => {
    if (busy) return
    const ws = Live.wallets()
    if (!ws.length) { openDlg('dlg-phone'); return }
    if (ws.length === 1) return connectWith(ws[0])
    showPicker(ws)
  },
  pick: (btn) => {
    const w = Live.wallets()[Number(btn.dataset.i)]
    closeDlg('dlg-wallets')
    if (w) connectWith(w)
  },
  connectQr: () => openDlg('dlg-phone'),
  buy: (tier) => run('Purchase', async () => {
    const kit = HARDWARE[tier]
    const hash = await Live.buyRig(tier, note)
    W.log('burn', `Burned for a ${kit.name} ${kit.power.toFixed(2)}×, sent to 0x0000...dEaD`, -kit.price)
    say(`${num(kit.price)} BC burned. Your ${kit.name} is mining.`, 'ok', hash)
    balloon('Rig purchased', `${num(kit.price)} BC sent to the burn address. Your ${kit.name} is mining at ${kit.power.toFixed(2)}× power.`, { icon: 'i-pick', ms: 8000 })
    blip('coin'); goTo('#rigs')
  }),
  upgrade: (btn) => run('Upgrade', async () => {
    const id = BigInt(btn.dataset.id)
    const sel = $(`select[data-rig="${btn.dataset.id}"]`)
    const tier = Number(sel?.value)
    const rig = Live.state().snap.rigs.find((r) => r.id === id)
    const cost = HARDWARE[tier].price - HARDWARE[rig.tier].price
    const hash = await Live.upgradeRig(id, tier, note)
    W.log('burn', `Burned to upgrade rig #${id} to ${HARDWARE[tier].name} ${HARDWARE[tier].power.toFixed(2)}×`, -cost)
    say(`${num(cost)} BC burned. Rig #${id} is now a ${HARDWARE[tier].name}.`, 'ok', hash)
    balloon('Rig upgraded', `Rig #${id} now mines at ${HARDWARE[tier].power.toFixed(2)}× power.`, { icon: 'i-pick' })
    blip('coin')
  }),
  claim: (btn) => run('Claim', async () => {
    const id = BigInt(btn.dataset.id)
    const amt = Live.state().snap.rigs.find((r) => r.id === id)?.pending ?? 0
    const hash = await Live.claim(id, note)
    W.log('mined', `Claimed from rig #${id}`, amt)
    say(`About ${fmt(amt)} BC claimed from rig #${id}.`, 'ok', hash)
    balloon('Incoming transaction', `+${fmt(amt)} BC mined by rig #${id}.`)
    blip('coin')
  }),
  claimAll: () => run('Claim', async () => {
    const amt = Live.state().snap.userPending
    const hash = await Live.claimAll(note)
    W.log('mined', 'Claimed from all rigs', amt)
    say(`About ${fmt(amt)} BC claimed.`, 'ok', hash)
    balloon('Incoming transaction', `+${fmt(amt)} BC mined by your rigs.`)
    blip('coin')
  }),
}

// ---------- painting ----------
const eraName = (e) => (e < ERAS.length ? `Era ${ERAS[e].n}` : `Era ${e + 1}`)

function rigCell(i) {
  const { account, snap } = Live.state()
  if (!snap) return 'Loading...'
  if (snap.rigCount >= snap.maxRigs) return 'Sold out'
  if (snap.rigCount >= snap.released) return `Next batch ${snap.nextRelease ? `at ${clockTime(snap.nextRelease * 1000)} UTC` : 'after the start'}`
  if (account && snap.userBought >= snap.maxPerWallet) return `Wallet limit (${snap.maxPerWallet})`
  if (!account) return `<button class="btn default" type="button" data-act="connect"><span>Connect to buy</span></button>`
  const price = snap.prices[i], short = price - snap.balance
  return `<button class="btn${short > 0 ? '' : ' default'}" type="button" data-act="buy-rig" data-hw="${i}"${short > 0 || busy ? ' disabled' : ''}><span>Burn ${num(price)} BC</span></button>${short > 0 ? `<small> need ${num(Math.ceil(short))} more</small>` : ''}`
}

function rigRows(snap) {
  return snap.rigs.map((r) => {
    const kit = HARDWARE[r.tier]
    const ups = HARDWARE.map((k, i) => (i > r.tier ? `<option value="${i}">${k.short} ${k.power.toFixed(2)}× · burn ${num(k.price - kit.price)} BC</option>` : '')).join('')
    return `<tr><td>#${r.id}</td><td><b>${kit.name}</b></td><td class="r">${kit.power.toFixed(2)}×</td><td class="r">${fmt(r.pending, 4)} BC</td>`
      + `<td><button class="btn" type="button" data-act="live-claim" data-id="${r.id}"${r.pending > 0 && !busy ? '' : ' disabled'}><span>Claim</span></button></td>`
      + `<td>${ups ? `<select class="field" data-rig="${r.id}" aria-label="Upgrade rig ${r.id} to">${ups}</select> <button class="btn" type="button" data-act="live-upgrade" data-id="${r.id}"${busy ? ' disabled' : ''}><span>Upgrade</span></button>` : 'Top level'}</td></tr>`
  }).join('')
}

function paint() {
  const { account, snap, wbtc, error } = Live.state()
  if (Live.enabled) {
    setText('connect-label', account ? Live.short(account) : 'Connect Wallet')
    setText('lv-wallet', account ? Live.short(account) : 'Not connected')
    live('lv-connect').forEach((n) => { n.hidden = Boolean(account) })
    if (snap) {
      if (snap.startTime && W.syncLive(snap.startTime * 1000, (snap.eraLength * 1000) / 21)) U.renderEra(false)
      if (snap.era !== shownEra || snap.startTime !== shownStart) { shownEra = snap.era; shownStart = snap.startTime; U.renderRewards() }
      setText('lv-balance', `${fmt(snap.balance)} BC`)
      setText('lv-power', `${(snap.userHashrate / 100).toFixed(2)}×`)
      setText('lv-pending', `${fmt(snap.userPending, 4)} BC`)
      setText('lv-rigs', snap.released < snap.maxRigs ? `${snap.rigCount} / ${snap.released} open (${snap.maxRigs} total)` : `${snap.rigCount} / ${snap.maxRigs}`)
      setText('lv-burned', `${num(snap.burned, 0)} BC`)
      setText('lv-rate', `${num(snap.emissionPerDay, 2)} BC`)
      setText('lv-wbtc', wbtc ? `${wbtc.earned.toFixed(8)} WBTC` : account ? '0.00000000 WBTC' : 'Connect wallet')
      setText('lv-mined', `${num(snap.emitted, 0)} BC`)
      setText('lv-claimed', `${num(snap.claimed, 0)} BC`)
      live('lv-claim-all').forEach((n) => { n.hidden = !(snap.rigs.length > 1); n.disabled = busy || !(snap.userPending > 0) })
      live('lv-rig-wrap').forEach((n) => { n.hidden = snap.rigs.length === 0 })
      const body = live('lv-rig-rows')[0]
      const html = rigRows(snap)
      if (body && body.dataset.html !== html) {
        const picked = Object.fromEntries($$('select[data-rig]', body).map((s) => [s.dataset.rig, s.value]))
        body.dataset.html = html
        body.innerHTML = html
        $$('select[data-rig]', body).forEach((s) => { if (picked[s.dataset.rig] && [...s.options].some((o) => o.value === picked[s.dataset.rig])) s.value = picked[s.dataset.rig] })
      }
      if (!snap.funded) say('The mining contract is waiting for its reserve. Rigs go on sale once it is funded.')
      else if (!snap.startTime && !busy && !live('lv-msg')[0]?.textContent) say('Rigs are on sale now. Mining begins for every rig at the same moment, when it is switched on.')
      else if (snap.now < snap.startTime && !busy && !live('lv-msg')[0]?.textContent) say(`Rigs are on sale now. Mining starts ${new Date(snap.startTime * 1000).toUTCString()}.`)
    }
    if (error && !busy) say(error, 'err')
    paintMarket()
    feedConsole()
    U.renderMining()
    U.renderBlock() // repaints the Rig Shop buttons and runs afterBlock below
  }
  paintFaucet()
}

// ---------- market: price and market cap from the pool, BTC from Chainlink ----------
const usd = (n) => '$' + (n >= 1000 ? Math.round(n).toLocaleString('en-US') : n >= 1 ? n.toFixed(2) : n.toPrecision(3))
let primed = false
function paintMarket() {
  const m = Live.state().market
  if (!m) return
  setText('mkt-price', usd(m.priceUsd))
  setText('mkt-cap', usd(m.mcapUsd))
  setText('mkt-btc', usd(m.btcUsd))
  setText('mkt-liq', usd(m.liqUsd))
  setText('mkt-holders', m.holders.toLocaleString('en-US'))
  setText('mkt-paid', `${m.paidWbtc.toFixed(8)} WBTC`)
  if (primed) return
  primed = true // the calculators start from the real market once; visitors can change the numbers after that
  const box = $('[data-live="refl"]')
  const sel = box?.querySelector('[data-refl="mcap"]'), btc = box?.querySelector('[data-refl="btc"]')
  if (sel) {
    const opt = document.createElement('option')
    opt.value = String(Math.round(m.mcapUsd)); opt.textContent = `Now: ${usd(m.mcapUsd)}`
    sel.prepend(opt); sel.value = opt.value
  }
  if (btc) btc.value = String(Math.round(m.btcUsd))
  box?.dispatchEvent(new Event('input', { bubbles: true }))
}

// The miner console prints the chain's real happenings as they arrive.
let fedCount = -1
function feedConsole() {
  const list = Live.history().list
  if (!list.length || list.length === fedCount) return
  const fresh = (fedCount < 0 ? list.slice(0, 13) : list.slice(0, list.length - fedCount)).slice(0, 13).reverse()
  if (fresh.length) U.consoleLines(fresh.map((e) => `> ${stamp(e.ts * 1000)} · ${e.text}`))
  fedCount = list.length
}

// Runs after every repaint of the client: the real numbers replace the simulated ones.
function afterBlock() {
  const { account, snap } = Live.state()
  if (Live.enabled) {
    setText('balance', account && snap ? fmt(snap.balance) : '0.00')
    setText('status-main', account ? `${CONFIG.chainName} · ${Live.short(account)}` : `${CONFIG.chainName} · wallet not connected`)
    setText('status-conn', 'on-chain')
    setText('status-blocks', `day ${W.dayNum()} of 147`)
    if (snap) {
      setText('burned', `${num(snap.burned, 0)} BC`)
      setText('hardware', snap.rigs.length ? `${snap.rigs.length} rig${snap.rigs.length > 1 ? 's' : ''} · ${(snap.userHashrate / 100).toFixed(2)}×` : 'No rig yet')
      setText('status-tx', `${snap.rigCount} of ${snap.maxRigs} rigs sold`)
    }
    const shown = account || 'Connect your wallet'
    const addr = $('#addr'); if (addr && addr.value !== shown) addr.value = shown
    live('addr-mirror').forEach((n) => { if (n.value !== shown) n.value = shown })
  }
  paintFaucet()
}

function clock() {
  const { snap } = Live.state()
  setText('clock', clockTime(Date.now()))
  if (!snap) return
  if (!snap.startTime) { // deployed, rigs on sale, mining not switched on yet
    setText('countdown-short', 'starts when mining is switched on')
    setText('cd-blocks', '--'); setText('cd-min', '--'); setText('cd-sec', '--')
    setText('cd-u1', 'DAYS'); setText('cd-u2', 'HOURS'); setText('cd-u3', 'MINUTES')
    return
  }
  const now = snap.now * 1000 + (Date.now() - snap.fetchedAt)
  const starting = now < snap.startTime * 1000
  const target = (starting ? snap.startTime : snap.nextHalving) * 1000
  const s = Math.max(0, Math.floor((target - now) / 1000))
  const p2 = (n) => String(n).padStart(2, '0')
  // production eras are 21 days: days, hours, minutes. A short rehearsal era: hours, minutes, seconds.
  const longEra = snap.eraLength >= 2 * 86400
  const a = longEra ? Math.floor(s / 86400) : Math.floor(s / 3600), b = longEra ? Math.floor(s / 3600) % 24 : Math.floor(s / 60) % 60, c = longEra ? Math.floor(s / 60) % 60 : s % 60
  const text = longEra ? `${a}d ${p2(b)}h ${p2(c)}m` : `${p2(a)}:${p2(b)}:${p2(c)}`
  setText('countdown-short', starting ? `mining starts in ${text}` : `${eraName(snap.era)} · ${text}`)
  setText('cd-blocks', String(a)); setText('cd-min', p2(b)); setText('cd-sec', p2(c))
  if (longEra !== unitsLong) { unitsLong = longEra; setText('cd-u1', longEra ? 'DAYS' : 'HOURS'); setText('cd-u2', longEra ? 'HOURS' : 'MINUTES'); setText('cd-u3', longEra ? 'MINUTES' : 'SECONDS') }
}
let unitsLong = null

// ---------- faucet ----------
// Our own captcha: the server draws the code, and the browser does a small proof of work while the visitor types.
let challenge = null // { id, image, salt, bits, localExp, work: Promise<nonce> }
function drawChallenge(svg) {
  const cv = live('captcha')[0]
  if (!cv) return Promise.resolve()
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      const dpr = Math.min(2, devicePixelRatio || 1)
      cv.width = 168 * dpr; cv.height = 46 * dpr
      const g = cv.getContext('2d')
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.drawImage(img, 0, 0, 168, 46)
      resolve()
    }
    img.onerror = () => resolve()
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
  })
}
// The proof of work starts once someone heads for the faucet (focuses the code box), never on a plain page visit.
const startWork = () => challenge && (challenge.work ??= solvePow(challenge.salt, challenge.bits))
export async function liveNewCaptcha() {
  const input = $('#f-cap')
  if (input) { input.value = ''; input.classList.remove('is-bad') }
  try {
    const c = await Live.faucetCaptcha()
    c.localExp = Date.now() + 9 * 60_000
    challenge = c
    if (document.activeElement === input) startWork()
    await drawChallenge(c.image)
    setText('captcha-text', 'Verification picture with five characters')
  } catch { challenge = null }
}
async function pollFaucet() {
  try { faucet = await Live.faucetStatus() } catch { /* keep the last answer */ }
  paintFaucet()
  if (challenge && Date.now() > challenge.localExp && !$('#f-cap')?.value) liveNewCaptcha() // an unused code went stale
}
function paintFaucet() {
  if (!Live.faucetEnabled || !faucet) return
  setText('claims-left', `${Math.max(0, FAUCET.perDay - faucet.claimsToday)} / ${FAUCET.perDay}`)
  const left = Math.max(0, Math.ceil((faucet.nextSlotAt - Date.now()) / 1000))
  setText('faucet-next', faucet.slotFree ? 'available now' : `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`)
}
const hms = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':') }
const STEP_OF = { signature: 0, stale: 0, cancelled: 0, captcha: 1, 'wallet-cooldown': 2, 'ip-cooldown': 2, 'hour-taken': 3, closed: 3, empty: 3 }

export async function liveFaucetClaim({ setFaucetMsg, wait }) {
  const steps = $$('[data-live="claim-steps"] li')
  steps.forEach((li) => { li.className = '' })
  const mark = (i, cls) => { if (steps[i]) steps[i].className = cls }
  const input = $('#f-cap')
  let keepCode = false
  try {
    mark(0, 'is-run')
    if (!Live.state().account) { setFaucetMsg('Connect your wallet...'); await Live.connect() }
    mark(0, 'is-ok'); mark(1, 'is-run')
    const answer = (input?.value || '').trim()
    if (!challenge || Date.now() > challenge.localExp) { mark(1, 'is-no'); setFaucetMsg('That code expired. Type the new one.', 'err'); blip('error'); return }
    if (answer.length < 5) {
      keepCode = true; mark(1, 'is-no')
      setFaucetMsg('Type the characters from the picture first.', 'err')
      input?.classList.add('is-bad'); input?.focus(); blip('error'); return
    }
    setFaucetMsg('Checking your computer...')
    const solution = { id: challenge.id, answer, nonce: await startWork() }
    setFaucetMsg('Sign the claim in your wallet. It costs nothing.')
    const res = await Live.faucetClaim(solution)
    for (let i = 0; i < steps.length; i++) { mark(i, 'is-run'); await wait(180); mark(i, 'is-ok') }
    W.log('faucet', 'From: $BC Faucet, 1 free coin', res.amount ?? 1)
    setFaucetMsg(res.txHash ? `1 BC is on its way to ${Live.short(Live.state().account)}.` : '1 BC approved for your wallet.', 'ok')
    balloon('Incoming transaction', '+1 BC from the $BC Faucet.')
    blip('coin')
    Live.refresh()
  } catch (e) {
    keepCode = e.code === 'cancelled' // nothing reached the server, the code is still good
    const at = STEP_OF[e.code] ?? 4
    for (let i = 0; i < at; i++) mark(i, 'is-ok')
    mark(at, 'is-no')
    if (e.code === 'captcha') input?.classList.add('is-bad')
    setFaucetMsg(e.retryAt ? `${e.message} Try again in ${hms(e.retryAt - Date.now())}.` : (e.message || 'The claim did not go through.'), 'err')
    blip('error')
  } finally {
    if (!keepCode) { await liveNewCaptcha(); if (input && steps[1]?.className === 'is-no') input.classList.add('is-bad') }
    pollFaucet()
  }
}

// ---------- boot ----------
export function initLive(opts) {
  if (!Live.enabled && !Live.faucetEnabled) return
  goTo = opts.goTo
  if (opts.openDlg) openDlg = opts.openDlg
  if (opts.closeDlg) closeDlg = opts.closeDlg
  hooks.afterBlock = afterBlock
  if (Live.enabled) {
    hooks.live = true
    hooks.rigCell = rigCell
    hooks.clock = clock
    hooks.reward = (k) => { const s = Live.state().snap; return s && s.startTime ? 50 / 2 ** (s.era + k) : null }
    hooks.hasRigs = () => (Live.state().snap?.rigs.length ?? 0) > 0
    hooks.miners = (b) => { // the real rigs-online count, replayed for past days from the chain's events
      const s = Live.state().snap
      if (!s) return null
      if (b === W.height()) return s.rigCount
      return Live.networkAt(b)?.rigs ?? null
    }
    hooks.myHash = () => { const s = Live.state().snap; return s ? (s.userHashrate / 100) * 2.1 : 0 }
    hooks.netHash = (b) => { // right now: the contract's live total; past blocks: replayed from events
      const s = Live.state().snap
      if (s && b === W.height()) return (s.totalHashrate / 100) * 2.1 / 1000
      const n = Live.networkAt(b); return n ? (n.hash / 100) * 2.1 / 1000 : 0
    }
    hooks.blockHash = (b) => Live.dayEvents(b)[0]?.tx // a day with real transactions wears a real hash
    hooks.dayRows = (sel) => {
      const evs = Live.dayEvents(sel)
      if (!evs.length) return [['Transactions', 'none this day']]
      return [['Transactions', evs.slice(0, 6).map((e) => `<a href="${esc(Live.txUrl(e.tx))}" target="_blank" rel="noopener">${esc(e.text)}</a>`).join('<br>')]]
    }
    hooks.passport = () => {
      const { account, snap } = Live.state()
      if (!account) return { member: 'Member #------', address: 'Connect your wallet', sessions: 0, hw: 'No rig yet' }
      const story = Live.minerStory()
      const rigs = snap?.rigs ?? []
      const best = rigs.length ? HARDWARE[Math.max(...rigs.map((r) => r.tier))] : null
      return {
        member: `Member ${memberNo(account)}`,
        address: account,
        sessions: story?.daysMined ?? 0,
        hw: best ? `${rigs.length} rig${rigs.length > 1 ? 's' : ''} · best ${best.name} ${best.power.toFixed(2)}×` : 'No rig yet',
      }
    }
    document.body.classList.add('is-live')
    live('live').forEach((n) => { n.hidden = false })
    live('connect-tool').forEach((n) => { n.hidden = false })
    // the simulation's controls have no place on the real chain
    $$('[data-sim-only], [data-act="skip"], [data-act="reset"], [data-act="new-address"], [data-act="send"], [data-act="book"], [data-act="copy"]').forEach((n) => { (n.parentElement?.tagName === 'LI' ? n.parentElement : n).hidden = true })
    $$('small').forEach((n) => { if (/^\(testnet\)$|^· testnet$/.test(n.textContent.trim())) n.hidden = true })
    $$('.title small').forEach((n) => { n.innerHTML = n.innerHTML.replace(' · testnet', '') })
    $$('.dlg-body p, .s-ver').forEach((n) => { if (/\(testnet\)| · testnet/.test(n.textContent)) n.innerHTML = n.innerHTML.replace(' (testnet)', '').replace(' · testnet', '') })
    live('hw-head').forEach((n) => { n.textContent = 'Buy' })
    live('infobar').forEach((n) => { n.innerHTML = `<b>$BC is live on ${esc(CONFIG.chainName)}.</b> Connect your wallet, burn $BC for a mining rig and it starts mining on its own. Hold 2,100 $BC or more and WBTC from every trade arrives in your wallet automatically.` })
    setText('ex-intro', 'Every day of the season is one block of the explorer: its reward, the rigs online and the real Ethereum transactions behind it.')
    setText('ex-title', 'Latest blocks')
    setText('ex-note', 'Read from the mining contract on Ethereum. Select a block to inspect it and open its transactions on Etherscan.')
    setText('mine-note', 'A rig mines on its own from the moment you buy it. Burn $BC for one in the Rig Shop below, and claim whenever you like.')
    if (CONFIG.buyUrl) live('lv-buy').forEach((n) => { n.href = CONFIG.buyUrl; n.hidden = false })
  }
  if (Live.faucetEnabled) {
    $('#f-cap')?.addEventListener('focus', startWork)
    $$('.faucet-form legend small').forEach((n) => { n.hidden = true })
    pollFaucet()
    setInterval(() => { if (!document.hidden) pollFaucet() }, 30_000)
  }
  Live.onChange(paint)
  Live.start()
}
