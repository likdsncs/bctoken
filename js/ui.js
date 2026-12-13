// ui.js - paints the testnet wallet into the client: status bar, lists, explorer, console, era changes.
import * as W from './wallet.js'
import { ERAS, TESTNET, FAUCET, STAMPS, MINING, blockReward, faucetReward, minersAt, connectionsAt, blockHash, virtualTime, stamp, clockTime, confirmations, money, num, memberNo, eraOf, nextHalvingAt } from './chain.js'
import { taskGraph, moveMarker } from './charts.js'

export const $ = (s, r = document) => r.querySelector(s)
export const $$ = (s, r = document) => [...r.querySelectorAll(s)]
export const live = (k) => $$(`[data-live="${k}"]`)
export const setText = (k, text) => live(k).forEach((n) => { if (n.textContent !== text) n.textContent = text })
export const reduced = matchMedia('(prefers-reduced-motion: reduce)')
// Live mode plugs in here (live-ui.js). Empty = the testnet simulation, untouched.
export const hooks = {}
const when = (t) => stamp(hooks.live ? W.realTime(t) : virtualTime(t))
const minersOf = (b) => (hooks.miners ? hooks.miners(b) : minersAt(b))
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const DAY_MS = 86_400_000

export const eraLabel = (e) => (e >= ERAS.length ? 'Genesis Season complete' : `Era ${ERAS[e].n} - ${ERAS[e].name}`)
const amtText = (v) => (Math.abs(v) >= 0.01 || v === 0 ? money(v) : v.toFixed(6))
const inView = (n) => { const r = n.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.width > 0 }

// ---------- sound: synthesised blips, off by default ----------
let audio
export function blip(kind) {
  if (!W.get().sound) return
  audio ||= new (window.AudioContext || window.webkitAudioContext)()
  const notes = { coin: [[988, .07], [1319, .18]], block: [[1760, .025]], halving: [[880, .12], [659, .12], [440, .32]], error: [[196, .2]], click: [[1400, .012]] }[kind] || []
  let t = audio.currentTime
  for (const [f, d] of notes) {
    const o = audio.createOscillator(), g = audio.createGain()
    o.type = kind === 'error' ? 'square' : 'sine'
    o.frequency.value = f
    g.gain.setValueAtTime(.0001, t)
    g.gain.exponentialRampToValueAtTime(kind === 'error' ? .05 : .12, t + .01)
    g.gain.exponentialRampToValueAtTime(.0001, t + d)
    o.connect(g).connect(audio.destination)
    o.start(t); o.stop(t + d + .02)
    t += d * .9
  }
}

// ---------- tray balloons ----------
let balloonTimer
export function balloon(title, text, { icon = 'i-coin', ms = 6500 } = {}) {
  const host = live('balloons')[0]
  clearTimeout(balloonTimer)
  host.innerHTML = `<div class="balloon" role="status"><b><svg aria-hidden="true"><use href="#${icon}"/></svg>${esc(title)}</b><span>${esc(text)}</span><button class="x" type="button" aria-label="Close">×</button></div>`
  const node = host.firstElementChild
  const close = () => { node.classList.add('is-leaving'); setTimeout(() => node.remove(), 260) }
  node.querySelector('.x').addEventListener('click', close)
  balloonTimer = setTimeout(close, ms)
}

// ---------- the signature: a number splits in half ----------
function splitTo(node, text) {
  if (node.textContent === text) return
  if (reduced.matches || !inView(node)) { node.textContent = text; return }
  const old = node.textContent
  const span = (cls, t, hide) => Object.assign(document.createElement('span'), { className: cls, textContent: t, ...(hide ? { ariaHidden: 'true' } : {}) })
  node.classList.add('is-splitting')
  node.replaceChildren(span('sp-new', text), span('sp-top', old, true), span('sp-bot', old, true))
  setTimeout(() => { node.classList.remove('is-splitting'); node.textContent = text }, 950)
}

// live mode reads the real era from the chain, so rewards stay right after the seventh era too
const realReward = (e, k = 0) => { const r = hooks.reward?.(k); return r == null ? blockReward(e + k) : r }
const rewardText = {
  block: (e) => `${num(realReward(e))} BC`,
  faucet: (e) => (e >= ERAS.length ? 'no more' : num(faucetReward(e))),
  next: (e) => `${num(realReward(e, 1))} BC`,
}
const ORD = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']

export function renderRewards() { $$('[data-reward]').forEach((n) => { const t = rewardText[n.dataset.reward](W.era()); if (n.textContent !== t) n.textContent = t }) }
let shownEra = -1
export function renderEra(animate) {
  const e = W.era()
  if (e === shownEra) return false
  const first = shownEra === -1
  shownEra = e
  document.body.classList.remove(...[...document.body.classList].filter((c) => c.startsWith('era-')))
  document.body.classList.add(`era-${Math.min(e, ERAS.length - 1)}`)
  setText('era-title', eraLabel(e))
  setText('status-era', eraLabel(e))
  setText('era-name', e >= ERAS.length ? 'Season complete' : ERAS[e].name)
  $$('[data-reward]').forEach((n) => {
    const text = rewardText[n.dataset.reward](e)
    animate && !first ? splitTo(n, text) : (n.textContent = text)
  })
  $$('[data-live="schedule"] tr[data-era]').forEach((tr) => tr.setAttribute('aria-selected', String(+tr.dataset.era === e)))
  $$('[data-live="era-tiles"] li').forEach((li) => { li.classList.toggle('is-current', +li.dataset.era === e); li.classList.toggle('is-past', +li.dataset.era < e) })
  $$('.gantt tbody tr').forEach((tr, i) => tr.classList.toggle('is-current', i === e))
  const tn = hooks.live ? '' : ' (testnet)'
  setText('cd-title', e < 6 ? `The ${ORD[e]} $BC halving${tn}` : e === 6 ? `The end of the Genesis Season${tn}` : 'Genesis Season complete')
  setText('cd-line', e < 6 ? `Era ${ERAS[e].n} - ${ERAS[e].name} is coming to an end.` : e === 6 ? 'The Satoshi Era closes the season.' : 'The end of the beginning. The next chapter awaits.')
  // the season is over: the hero's calls to action become the ending
  const cta = $('.halving-bar .cta')
  if (cta && e >= ERAS.length && !hooks.live) cta.innerHTML = '<button class="btn big default" type="button" data-act="passport"><span>Save my Mining Passport</span></button><button class="btn big" type="button" data-act="reset"><span>Replay the season</span></button>'
  if (animate && !first && !reduced.matches) {
    $$('.coin-split').forEach((c) => { c.classList.remove('go'); void c.offsetWidth; c.classList.add('go') })
    live('era-name').forEach((n) => { n.classList.remove('flash'); void n.offsetWidth; n.classList.add('flash') })
  }
  return !first
}

// ---------- mining controls ----------
export function renderMining() {
  if (hooks.live) {
    const on = Boolean(hooks.hasRigs?.())
    live('mine-icon').forEach((n) => n.setAttribute('href', '#i-pick'))
    live('mine-label').forEach((n) => { const html = 'My <u class="ak">M</u>ining Rigs'; if (n.innerHTML !== html) n.innerHTML = html })
    setText('mine-cta', on ? 'My Mining Rigs' : 'Get a Mining Rig')
    setText('mine-cta-2', on ? 'My Rigs' : 'Get a Rig')
    setText('mine-cta-3', on ? 'My Rigs' : 'Get a Rig')
    setText('gen-check', on ? '\u2713' : '')
    setText('miner-state', on ? '\u25cf MINING' : '\u25cb NO RIG YET')
    return
  }
  const on = W.get().mining
  $$('.tool[data-act="mine"]').forEach((b) => b.setAttribute('aria-pressed', String(on)))
  live('mine-icon').forEach((u) => u.setAttribute('href', on ? '#i-stop' : '#i-pick'))
  live('mine-label').forEach((n) => { n.innerHTML = on ? 'Stop <u class="ak">M</u>ining' : 'Start <u class="ak">M</u>ining' })
  setText('mine-cta', on ? 'Stop Mining $BC' : 'Start Mining $BC')
  setText('mine-cta-2', on ? 'Stop Mining' : 'Start Mining')
  setText('mine-cta-3', on ? 'Stop Mining' : 'Start Mining')
  setText('gen-check', on ? '✓' : '')
  setText('miner-state', on ? '● MINING' : W.seasonOver() ? '■ SEASON COMPLETE' : '○ STANDBY')
}

// ---------- miner console ----------
export function consoleLines(lines, cls = '') {
  const box = live('console')[0]
  if (!box) return
  lines.forEach((t) => box.append(Object.assign(document.createElement('p'), { textContent: t, className: cls })))
  const ps = box.querySelectorAll('p:not(.con-head)')
  for (let i = 0; i < ps.length - 13; i++) ps[i].remove()
}

// ---------- per-block render ----------
const graph = []
let lastRowId = Infinity
let selected = null // null = follow the newest block
export const selectBlock = (b) => { selected = b; renderExplorer() }

export function renderBlock() {
  const st = W.get(), h = W.height(), e = eraOf(h), kit = W.rig()
  const myHash = hooks.myHash ? hooks.myHash() : st.mining && kit ? 2.1 * kit.power : 0
  const netHash = (b) => hooks.netHash?.(b) ?? (minersAt(b) * MINING.avgPower * 2.1) / 1000
  setText('status-main', st.mining ? `Generating · ${myHash.toFixed(2)} KH/s` : W.seasonOver() ? 'Genesis Season complete - the end of the beginning' : 'Testnet - demo, no real tokens')
  setText('status-conn', `${connectionsAt(h)} connections`)
  setText('status-blocks', `${h} block${h === 1 ? '' : 's'}`)
  setText('status-tx', `${st.rows.length} transaction${st.rows.length === 1 ? '' : 's'}`)
  setText('balance', W.balance().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }))
  setText('height', `#${h}`)
  setText('miners', `${minersOf(h) ?? 0} / ${MINING.maxRigs}`)
  { const nh = netHash(h); setText('net-hash', nh > 0 && nh < 1 ? `${(nh * 1000).toFixed(2)} KH/s` : `${nh.toFixed(2)} MH/s`) }
  setText('burned', `${num(st.burned)} BC`)
  setText('my-hash', `${myHash.toFixed(2)} KH/s`)
  setText('hardware', kit ? `${kit.name} · ${kit.power.toFixed(2)}×` : 'No rig yet')
  setText('tm-cap', `· green: network · yellow: you (${myHash.toFixed(2)} KH/s)`)
  live('addr-mirror').forEach((n) => { n.value = st.address })
  const addr = $('#addr'); if (addr && addr.value !== st.address) addr.value = st.address

  // the graph opens with the network's recent history, like Task Manager after it has been running a while
  if (graph.length === 0) for (let b = Math.max(0, h - 29); b < h; b++) graph.push({ h: b, net: netHash(b), me: 0 })
  if (graph.length === 0 || graph[graph.length - 1].h !== h) {
    graph.push({ h, net: netHash(h), me: myHash })
    if (graph.length > 30) graph.shift()
  } else graph[graph.length - 1].me = myHash
  const tm = live('tm-graph')[0]
  if (tm) taskGraph(tm, [{ data: graph.map((g) => g.net), lo: .3, hi: .7, cls: 'line' }, { data: graph.map((g) => g.me), lo: 0, hi: 4.6, cls: 'line2' }], h)
  const em = live('emissions')[0]
  if (em) moveMarker(em, h)
  setText('em-cap', hooks.live ? (W.seasonOver() ? 'Genesis Season complete' : `day ${W.dayNum()} of 147`) : W.seasonOver() ? 'testnet season complete' : `testnet is on day ${h} of 147`)

  renderTx(st, h)
  renderExplorer()
  renderPassport(st, kit)
  // faucet stats: one coin is released per hour, so the hours gone today are the coins gone today
  const hourMs = DAY_MS / FAUCET.perDay, intoDay = Date.now() % DAY_MS
  const used = Math.min(FAUCET.perDay, Math.floor(intoDay / hourMs) + (W.claimedToday() ? 1 : 0))
  const left = Math.ceil((hourMs - (intoDay % hourMs)) / 1000)
  setText('claims-left', `${FAUCET.perDay - used} / ${FAUCET.perDay}`)
  setText('faucet-budget', `${num(FAUCET.perDay * faucetReward(e))} BC`)
  setText('faucet-next', `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`)
  hooks.afterBlock?.()
}

const EMPTY_TX = live('tx-rows')[0]?.innerHTML ?? ''
function renderTx(st, h) {
  const tb = live('tx-rows')[0]
  if (!st.rows.length) {
    if (!tb.querySelector('tr.empty')) {
      tb.innerHTML = EMPTY_TX
      tb.querySelectorAll('[data-reward]').forEach((n) => { n.textContent = rewardText[n.dataset.reward](W.era()) })
    }
    return
  }
  const maxId = st.rows[0].id
  tb.innerHTML = st.rows.slice(0, 160).map((r) => {
    const neg = r.amt < 0
    return `<tr${r.id > lastRowId ? ' class="is-new"' : ''}><td class="st">${hooks.live ? 'confirmed' : confirmations(Math.max(0, h - r.h))}</td><td class="dt">${when(r.t)}</td><td class="desc">${esc(r.desc)}</td><td class="r ${neg ? 'amt' : 'na'}">${neg ? amtText(r.amt) : ''}</td><td class="r ${neg ? 'na' : 'amt'}">${neg ? '' : '+' + amtText(r.amt)}</td></tr>`
  }).join('')
  lastRowId = maxId
}
export const markRowsSeen = () => { lastRowId = W.get().rows[0]?.id ?? 0 }

const age = (b) => {
  const min = Math.max(0, Math.round(((W.testnetNow() - b * TESTNET.blockMs) * (hooks.live ? 1 : 150)) / 60_000))
  return min < 1 ? 'now' : min < 60 ? `${min} min` : min < 2880 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} days`
}

function renderExplorer() {
  const tb = live('blocks')[0]
  if (!tb) return
  const h = W.height()
  const list = Array.from({ length: Math.min(8, h + 1) }, (_, i) => h - i)
  const sel = selected ?? h
  const hashOf = (b) => hooks.blockHash?.(b) ?? blockHash(b)
  tb.innerHTML = list.map((b) => `<tr tabindex="0" data-b="${b}" aria-selected="${b === sel}"><td>#${b}</td><td class="hash">${hashOf(b).slice(0, 16)}…</td><td class="r">${b === 0 ? 'genesis' : num(blockReward(eraOf(b))) + ' BC'}</td><td class="r">${b === 0 ? '-' : (minersOf(b) ?? '-').toLocaleString('en-US')}</td><td class="r">${age(b)}</td></tr>`).join('')
  const mine = W.get().rows.find((r) => r.kind === 'mined' && r.h === sel)
  const tag = sel === 0 ? ' (genesis)' : sel % TESTNET.eraBlocks === 0 ? ` (halving → Era ${ERAS[eraOf(sel)]?.n ?? 'end'})` : ''
  const rows = [
    ['Height', `#${sel}${tag}`],
    ['Time', hooks.live ? `${when(sel * TESTNET.blockMs)} UTC` : `${stamp(virtualTime(sel * TESTNET.blockMs))} UTC (virtual)`],
    ['Hash', `<span class="hash">${hashOf(sel)}</span>`],
    ['Previous', sel ? `<span class="hash">${hashOf(sel - 1).slice(0, 24)}…</span>` : 'none'],
    ['Reward', sel ? (minersOf(sel) == null ? `${num(blockReward(eraOf(sel)))} BC a block, split over the rigs online` : `${num(blockReward(eraOf(sel)))} BC, split over ${minersOf(sel).toLocaleString('en-US')} miners`) : 'none - the genesis block pays nobody'],
    ['Your share', mine ? `+${amtText(mine.amt)} BC` : '-'],
    ...(sel === 0 ? [['Message', '03/Jan/2009 · The beginning, again.']] : []),
    ['Type', hooks.live ? 'One day of the Genesis Season: 500 blocks' : 'Virtual block - not a blockchain transaction'],
    ...(hooks.dayRows?.(sel) ?? []),
  ]
  live('block-detail')[0].innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')
}

let litStamps = -1
function renderPassport(st, kit) {
  const pp = hooks.passport?.() // live mode: the real chain's answers
  const sessions = pp ? pp.sessions : st.sessions
  setText('pp-member', pp ? pp.member : `Member ${memberNo(st.address)}`)
  setText('pp-addr', pp ? pp.address : st.address)
  setText('pp-sessions', String(sessions))
  setText('pp-hw', pp ? pp.hw : kit ? `${kit.name} · ${kit.power.toFixed(2)}×` : 'No rig yet')
  live('pp-bar').forEach((n) => n.style.setProperty('--v', `${Math.min(100, (sessions / 147) * 100)}%`))
  $$('[data-live="stamps"] li').forEach((li) => {
    const on = sessions >= +li.dataset.need
    li.classList.toggle('is-new', on && litStamps >= 0 && litStamps < +li.dataset.need)
    li.classList.toggle('is-on', on)
  })
  litStamps = sessions
  // Rig Shop: every row is either the rig in use, one you upgraded past, or a burn button
  $$('[data-live="hw-table"] tr[data-hw]').forEach((tr) => {
    if (hooks.rigCell) { const html = hooks.rigCell(+tr.dataset.hw), cell = tr.querySelector('.hw-state'); if (cell.dataset.html !== html) { cell.dataset.html = html; cell.innerHTML = html } return }
    const i = +tr.dataset.hw, owned = i <= st.rig, current = i === st.rig
    tr.classList.toggle('is-unlocked', owned)
    tr.classList.toggle('is-current', current)
    const q = W.rigQuote(i)
    const html = current ? 'In use' : owned ? 'Upgraded past'
      : `<button class="btn${q.error ? '' : ' default'}" type="button" data-act="buy-rig" data-hw="${i}"${q.error ? ' disabled' : ''}><span>${st.rig >= 0 ? 'Upgrade: burn' : 'Burn'} ${num(q.cost)} BC</span></button>${q.error === 'funds' ? `<small> need ${num(Math.ceil(q.cost - W.balance()))} more</small>` : ''}`
    const cell = tr.querySelector('.hw-state')
    if (cell.dataset.html !== html) { cell.dataset.html = html; cell.innerHTML = html }
  })
}

// ---------- every frame-ish: countdown and clock ----------
export function renderClock() {
  if (hooks.clock) { hooks.clock(); return }
  const h = W.height()
  if (W.seasonOver()) {
    setText('countdown-short', 'season complete')
    setText('cd-blocks', '0'); setText('cd-min', '00'); setText('cd-sec', '00')
  } else {
    const s = Math.max(0, Math.ceil(W.msToNextHalving() / 1000))
    const next = nextHalvingAt(h)
    setText('countdown-short', `${next === TESTNET.seasonBlocks ? 'season end' : `block ${next}`} · ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)
    setText('cd-blocks', String(next - h))
    setText('cd-min', String(Math.floor(s / 60)).padStart(2, '0'))
    setText('cd-sec', String(s % 60).padStart(2, '0'))
  }
  setText('clock', clockTime(virtualTime(W.testnetNow())))
}

export const passportStamps = () => STAMPS.map((need) => W.get().sessions >= need)
