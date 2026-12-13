// main.js - boots the client and wires every control. One loop drives the testnet clock.
import * as W from './wallet.js'
import * as U from './ui.js'
import { blockReward, eraOf, isAddress, num, money, HARDWARE, MINING } from './chain.js'
import { emissions, diskPie, eraColumns, cumulative } from './charts.js'
import { savePassport } from './passport.js'
import * as Live from './live.js'
import { initLive, liveActions, liveFaucetClaim, liveNewCaptcha } from './live-ui.js'

const { $, $$, live, setText, balloon, blip, reduced } = U
const app = $('#app')
const ALICE = '1ALiCeJ7vQ2pW9tHbXkR4mN8sD3fG6yZ5e'
const wait = (ms) => new Promise((r) => setTimeout(r, reduced.matches ? 0 : ms))
const hms = (ms) => { const s = Math.ceil(ms / 1000); return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':') }
const session = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : sessionStorage.setItem(k, v) } catch { return null } }

// ---------- the loop ----------
function loop() {
  const r = W.tick()
  if (r.blocks.length) {
    const halved = U.renderEra(true)
    U.renderBlock()
    U.renderMining()
    r.mined.slice(-3).forEach((m) => U.consoleLines([`> Day ${m.h} · ${MINING.blocksPerDay} blocks × ${num(blockReward(eraOf(m.h)))} BC · your share +${m.amt.toFixed(2)} BC`]))
    if (r.mined.length) blip('block')
    if (r.unlocked) {
      U.consoleLines([`> New hardware unlocked: ${r.unlocked.name} (${r.unlocked.power.toFixed(2)}×)`], 'gold')
      balloon('New hardware', `${r.unlocked.name}: mining power ${r.unlocked.power.toFixed(2)}×.`, { icon: 'i-pick' })
    } else if (r.stamps.length) {
      balloon('Mining Passport', `New stamp after ${r.stamps.at(-1)} day${r.stamps.at(-1) > 1 ? 's' : ''} of mining. See the Passport tab.`, { icon: 'i-passport' })
    }
    if (r.halving && halved) onHalving(r.halving)
    if (r.seasonEnd) onSeasonEnd()
  }
  U.renderClock()
  if (cooldownShown) {
    const b = W.claimBlocker()
    if (b?.reason === 'cooldown') setFaucetMsg(`Rejected: you already claimed today. Next claim in ${hms(b.wait)}.`, 'err')
  }
}

function onHalving({ b, era }) {
  balloon(`Halving at block ${b}`, `Block reward ${num(blockReward(era - 1))} → ${num(blockReward(era))} BC. Rig prices stay the same. Welcome to ${U.eraLabel(era)}.`, { icon: 'i-halving', ms: 9000 })
  U.consoleLines([`> HALVING at block #${b}: reward ${num(blockReward(era - 1))} → ${num(blockReward(era))} BC`], 'gold')
  blip('halving')
}
function onSeasonEnd() {
  U.renderMining()
  U.consoleLines(['> Genesis Season complete. The end of the beginning.'], 'gold')
  balloon('Genesis Season complete', 'The end of the beginning: 147 days, 7 eras, 6 halvings. Save your Mining Passport - File menu or the Passport tab.', { icon: 'i-award', ms: 10000 })
  blip('halving')
}

// ---------- actions (data-act) ----------
const actions = {
  mine: toggleMining,
  'buy-rig': (btn) => (Live.enabled ? liveActions.buy(+btn.dataset.hw) : buyRig(+btn.dataset.hw)),
  connect: () => liveActions.connect(),
  'connect-qr': () => liveActions.connectQr(),
  'pick-wallet': (btn) => liveActions.pick(btn),
  'live-claim': (btn) => liveActions.claim(btn),
  'live-claim-all': () => liveActions.claimAll(),
  'live-upgrade': (btn) => liveActions.upgrade(btn),
  rigs: () => goTo('#rigs'),
  skip: () => { if (!W.skipToHalving()) balloon('Genesis Season complete', 'There are no halvings left this season. Reset the testnet wallet (File menu) to replay it.', { icon: 'i-award' }); loop() },
  faucet: () => goTo('#faucet', '#f-cap'),
  claim: runClaim,
  copy: copyAddress,
  send: () => openDlg('dlg-send', '#s-to'),
  book: () => openDlg('dlg-book'),
  'pay-alice': () => { closeDlg('dlg-book'); openDlg('dlg-send', '#s-amt'); $('#s-to').value = ALICE },
  about: () => openDlg('dlg-about'),
  tip: () => { nextTip(); openDlg('dlg-tip') },
  'tip-next': nextTip,
  plan: () => goTo('#plan', '.np-body'),
  passport: doSavePassport,
  goto: (btn) => goTo(btn.dataset.to),
  reset: () => openDlg('dlg-reset'),
  'reset-yes': () => { W.reset(); session('bc-splash', ''); location.reload() },
  'new-address': () => { W.newAddressNow(); U.renderBlock(); balloon('Your address changed', W.get().address, { icon: 'i-info' }) },
  sound: () => { W.setPref({ sound: !W.get().sound }); setSoundUI(); blip('coin') },
  'captcha-new': newCaptcha,
  minimize,
  maximize: () => app.classList.toggle('is-max'),
  close: closeApp,
  restore,
  'toggle-app': () => (app.hidden ? restore() : minimize()),
  tray: () => balloon('BC Core', Live.enabled ? `${U.eraLabel(W.era())} · day ${W.dayNum()} of 147` : `Balance ${money(W.balance())} BC · ${U.eraLabel(W.era())} · ${W.height()} blocks · ${W.get().mining ? 'generating' : 'not mining'}`),
}

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-act]')
  if (!btn || btn.type === 'checkbox') return
  if (btn.tagName === 'A') ev.preventDefault()
  closeMenus()
  actions[btn.dataset.act]?.(btn)
})
$('[data-act="tips-startup"]')?.addEventListener('change', (e) => W.setPref({ tips: e.target.checked }))

function goTo(sel, focusSel) {
  if (app.hidden) restore()
  $(sel)?.scrollIntoView({ behavior: reduced.matches ? 'auto' : 'smooth', block: 'start' })
  if (focusSel) setTimeout(() => $(focusSel)?.focus({ preventScroll: true }), reduced.matches ? 0 : 650)
}

// ---------- mining ----------
function buyRig(i) {
  const r = W.buyRig(i)
  if (r.error === 'funds') { balloon('Not enough $BC', `This rig costs ${num(r.cost)} BC to burn. Your balance is ${money(W.balance())} BC.`, { icon: 'i-warn' }); blip('error'); return }
  if (r.error) return
  U.renderBlock()
  U.renderMining()
  U.consoleLines([`> ${num(r.cost)} BC burned. ${r.kit.name} online at ${r.kit.power.toFixed(2)}×.`], 'gold')
  balloon(r.from >= 0 ? 'Rig upgraded' : 'Rig purchased', `${num(r.cost)} BC sent to the burn address. ${r.kit.name} is yours at ${r.kit.power.toFixed(2)}× power.${W.get().mining ? '' : ' Press Start Mining.'}`, { icon: 'i-pick', ms: 8000 })
  blip('coin')
}
function toggleMining() {
  if (Live.enabled) { balloon('Mining is passive', 'A rig mines on its own from the moment you buy it. Your rigs and the Claim button are in the Mining tab.', { icon: 'i-pick', ms: 7000 }); goTo('#rigs'); return }
  const on = !W.get().mining
  if (on && !W.rig()) {
    balloon('You need a rig first', `Mining rigs are bought by burning $BC, from ${num(HARDWARE[0].price)} BC for a CPU Miner. The Rig Shop is in the Mining tab.`, { icon: 'i-pick', ms: 8000 })
    goTo('#rigs')
    return
  }
  if (!W.setMining(on)) { balloon('Genesis Season complete', 'Mining has ended for this season. Reset the testnet wallet (File menu) to replay it.', { icon: 'i-award' }); return }
  U.renderMining()
  U.renderBlock()
  blip('click')
  if (!on) { U.consoleLines(['> Mining stopped. Session saved.'], 'dim'); return }
  ;['> Initializing BC Core...', '> Wallet authenticated.', '> Virtual hardware connected.', '> Mining pool synchronized.', '> Rewards accrue to your rig. Claim any time.', '> Searching for next virtual block...']
    .forEach((l, i) => setTimeout(() => U.consoleLines([l]), reduced.matches ? 0 : i * 150))
  if (!W.get().rows.some((r) => r.kind === 'mined')) balloon('Generating', 'Your rig is mining. Every testnet block (4 s) stands for one day of blocks and pays your share straight into All Transactions.', { icon: 'i-pick' })
}

// ---------- faucet ----------
const CHARS = 'ACDEFHJKLMNPRTUVWXY34679'
let code = ''
let cooldownShown = false
function newCaptcha() {
  if (Live.faucetEnabled) { liveNewCaptcha(); return } // the real faucet's code comes from the server
  code = Array.from({ length: 5 }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join('')
  const cv = live('captcha')[0]
  if (!cv) return
  const dpr = Math.min(2, devicePixelRatio || 1)
  cv.width = 168 * dpr; cv.height = 46 * dpr
  const g = cv.getContext('2d')
  g.setTransform(dpr, 0, 0, dpr, 0, 0)
  g.fillStyle = '#F3F1E6'; g.fillRect(0, 0, 168, 46)
  for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(60,60,110,${Math.random() * .35})`; g.fillRect(Math.random() * 168, Math.random() * 46, 1.5, 1.5) }
  ;[...code].forEach((ch, i) => {
    g.save()
    g.translate(18 + i * 30, 30 + Math.sin(i * 1.7) * 5)
    g.rotate((Math.random() - .5) * .7)
    g.font = `700 ${24 + Math.round(Math.random() * 6)}px Georgia, "Times New Roman", serif`
    g.fillStyle = ['#23235F', '#5F2323', '#1F4F2A', '#4A2A6A'][i % 4]
    g.fillText(ch, -8, 8)
    g.restore()
  })
  g.strokeStyle = 'rgba(35,35,95,.55)'; g.lineWidth = 1.4; g.beginPath()
  for (let x = 0; x <= 168; x += 4) g.lineTo(x, 24 + Math.sin(x / 11) * 9)
  g.stroke()
  setText('captcha-text', `Verification code: ${[...code].join(' ')}`)
  const input = $('#f-cap'); if (input) input.value = ''
}
function setFaucetMsg(text, cls = '') {
  const m = live('faucet-msg')[0]
  if (m.textContent !== text) m.textContent = text
  m.className = `msg ${cls}`
}
let claiming = false
async function runClaim() {
  if (claiming) return
  if (Live.faucetEnabled) { claiming = true; try { await liveFaucetClaim({ setFaucetMsg, wait }) } finally { claiming = false } return }
  const input = $('#f-cap')
  if (input.value.trim().toUpperCase() !== code) {
    setFaucetMsg(input.value.trim() ? "The characters didn't match. Try again." : 'Type the characters from the picture first.', 'err')
    input.classList.add('is-bad'); input.focus(); blip('error')
    return
  }
  claiming = true; cooldownShown = false
  const steps = $$('[data-live="claim-steps"] li')
  steps.forEach((li) => { li.className = '' })
  const block = W.claimBlocker()
  setFaucetMsg('Processing claim…')
  for (let i = 0; i < steps.length; i++) {
    steps[i].className = 'is-run'
    await wait(330)
    if (block && i === (block.reason === 'season' ? 3 : 2)) {
      steps[i].className = 'is-no'
      if (block.reason === 'season') setFaucetMsg('The Genesis Season is complete - the faucet is closed.', 'err')
      else { cooldownShown = true; setFaucetMsg(`Rejected: you already claimed today. Next claim in ${hms(block.wait)}.`, 'err') }
      blip('error'); newCaptcha(); claiming = false
      return
    }
    steps[i].className = 'is-ok'
  }
  const r = W.claim()
  U.renderBlock()
  setFaucetMsg(`${num(r.amt)} BC credited to your balance. It's in All Transactions.`, 'ok')
  balloon('Incoming transaction', `+${num(r.amt)} BC from the $BC Faucet. Balance: ${money(W.balance())} BC.`)
  blip('coin'); newCaptcha(); claiming = false
}
$('#f-cap')?.addEventListener('input', (e) => {
  const v = e.target.value.trim().toUpperCase()
  if (!v || v === code || Live.faucetEnabled) { e.target.classList.remove('is-bad'); if (!cooldownShown && live('faucet-msg')[0].classList.contains('err')) setFaucetMsg('') }
})
$('#f-cap')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') runClaim() })

// ---------- send / address book / copy ----------
const sendForm = $('[data-form="send"]')
function validateSend(show) {
  const to = $('#s-to').value.trim(), amt = Number($('#s-amt').value.replace(',', '.'))
  const badTo = !isAddress(to), badAmt = !(amt > 0) || amt > W.balance() + 1e-9
  const msg = badTo ? 'Enter a valid $BC address - it starts with 1.' : !(amt > 0) ? 'Enter an amount above 0.' : badAmt ? `Insufficient funds: your balance is ${money(W.balance())} BC. Claim from the faucet or mine first.` : ''
  $('#s-to').classList.toggle('is-bad', show && badTo)
  $('#s-amt').classList.toggle('is-bad', show && !badTo && badAmt)
  const m = live('send-msg')[0]
  m.textContent = show ? msg : ''
  m.className = `msg${msg ? ' err' : ''}`
  return msg ? null : { to, amt }
}
sendForm.addEventListener('input', () => { if (sendForm.dataset.tried) validateSend(true) })
sendForm.addEventListener('submit', (e) => {
  e.preventDefault()
  sendForm.dataset.tried = '1'
  const ok = validateSend(true)
  if (!ok) { blip('error'); return }
  const label = ok.to === ALICE ? 'Alice' : ''
  W.send(ok.to, label, ok.amt)
  sendForm.reset(); delete sendForm.dataset.tried; validateSend(false)
  closeDlg('dlg-send')
  U.renderBlock()
  balloon('Coins sent', `${money(ok.amt)} BC to ${label || ok.to}. It confirms over the next blocks.`, { icon: 'i-send' })
  blip('coin')
})
live('book')[0]?.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-pay]')
  $$('[data-live="book"] tr').forEach((r) => r.setAttribute('aria-selected', String(r === tr)))
})
live('book')[0]?.addEventListener('dblclick', (e) => { if (e.target.closest('tr[data-pay]')) actions['pay-alice']() })

async function copyAddress() {
  const a = W.get().address
  try { await navigator.clipboard.writeText(a) } catch { const i = $('#addr'); i.select(); document.execCommand('copy') }
  balloon('Copied to clipboard', a, { icon: 'i-info', ms: 4000 })
}

async function doSavePassport() {
  try {
    const name = await savePassport()
    balloon('Mining Passport saved', `${name} - your testnet run as a 2009 screenshot. Post it.`, { icon: 'i-passport' })
    blip('coin')
  } catch {
    balloon('Could not save the passport', 'Your browser blocked the image. Try another browser.', { icon: 'i-warn' })
  }
}

// ---------- menus ----------
const titles = $$('.menu-title')
const menuOf = (t) => $(`#menu-${t.dataset.menu}`)
function openMenu(t, focusFirst) {
  closeMenus(t)
  menuOf(t).hidden = false
  t.setAttribute('aria-expanded', 'true')
  if (focusFirst) menuOf(t).querySelector('button')?.focus()
}
function closeMenus(except) {
  titles.forEach((t) => { if (t !== except) { t.setAttribute('aria-expanded', 'false'); menuOf(t).hidden = true } })
}
titles.forEach((t) => {
  t.addEventListener('click', (e) => { e.stopPropagation(); t.getAttribute('aria-expanded') === 'true' ? closeMenus() : openMenu(t, e.detail === 0) })
  t.addEventListener('pointerenter', () => { if (titles.some((x) => x.getAttribute('aria-expanded') === 'true') && t.getAttribute('aria-expanded') !== 'true') openMenu(t) })
})
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menubar')) closeMenus() })
$$('.menu').forEach((m) => m.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
  e.preventDefault()
  const items = [...m.querySelectorAll('button')], i = items.indexOf(document.activeElement)
  items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus()
}))

const ACCESS = { KeyF: () => openMenu(titles[0], true), KeyO: () => openMenu(titles[1], true), KeyH: () => openMenu(titles[2], true), KeyS: actions.send, KeyA: actions.book, KeyG: actions.faucet, KeyM: actions.mine, KeyC: actions.copy }
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { closeMenus(); closeTopDlg(); return }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); doSavePassport(); return }
  const typing = e.target.closest('input, textarea, select')
  if (e.altKey && !e.ctrlKey && !e.metaKey && !typing && ACCESS[e.code]) { e.preventDefault(); ACCESS[e.code]() }
})

// ---------- dialogs ----------
let z = 70
function openDlg(id, focusSel) {
  const d = $(`#${id}`)
  if (d.hidden) {
    d.hidden = false
    d.style.left = `${Math.max(8, (innerWidth - d.offsetWidth) / 2)}px`
    d.style.top = `${Math.max(8, (innerHeight - d.offsetHeight) / 2.4)}px`
    d.classList.remove('is-opening'); void d.offsetWidth; d.classList.add('is-opening')
  }
  d.style.zIndex = ++z
  ;(focusSel ? $(focusSel) : d.querySelector('.btn.default'))?.focus()
}
const closeDlg = (id) => { $(`#${id}`).hidden = true }
function closeTopDlg() {
  const open = $$('.dlg:not([hidden])').sort((a, b) => +b.style.zIndex - +a.style.zIndex)[0]
  if (open) open.hidden = true
}
$$('.dlg [data-close]').forEach((b) => b.addEventListener('click', () => { b.closest('.dlg').hidden = true }))
$$('.dlg').forEach((d) => d.addEventListener('pointerdown', () => { d.style.zIndex = ++z }))
$$('.dlg .titlebar').forEach((bar) => bar.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button') || e.pointerType === 'touch') return
  const d = bar.closest('.dlg'), dx = e.clientX - d.offsetLeft, dy = e.clientY - d.offsetTop
  bar.setPointerCapture(e.pointerId)
  const move = (m) => { d.style.left = `${Math.min(innerWidth - 60, Math.max(-d.offsetWidth + 80, m.clientX - dx))}px`; d.style.top = `${Math.min(innerHeight - 40, Math.max(0, m.clientY - dy))}px` }
  bar.addEventListener('pointermove', move)
  bar.addEventListener('pointerup', () => bar.removeEventListener('pointermove', move), { once: true })
}))

// ---------- window states ----------
const taskBtn = $('.task-btn')
function minimize() {
  const hide = () => { app.classList.remove('is-min'); app.hidden = true; document.body.classList.add('app-hidden'); taskBtn.classList.remove('is-active') }
  if (reduced.matches) return hide()
  app.classList.add('is-min')
  setTimeout(hide, 300)
}
function restore() {
  taskBtn.hidden = false
  taskBtn.classList.add('is-active')
  if (!app.hidden) { scrollTo({ top: 0, behavior: reduced.matches ? 'auto' : 'smooth' }); return }
  app.hidden = false
  document.body.classList.remove('app-hidden')
  app.classList.add('is-restoring')
  setTimeout(() => app.classList.remove('is-restoring'), 320)
}
function closeApp() {
  minimize()
  taskBtn.hidden = true
  balloon('BC Core is still running', `It sits in the tray${W.get().mining ? ' and keeps mining' : ''}. Open it again from the BC Core icon on the desktop.`, { icon: 'i-coin' })
}

// ---------- tips, sound ----------
const TIPS = [
  'Every 21 days the block reward halves: 50 → 25 → 12.5 BC. Six halvings in one season.',
  'Mining rigs are bought by burning $BC. Every coin you pay for a rig is gone from the supply for good.',
  'Only 210 mining rigs will ever exist, released 30 a day over the first week, up to 3 per wallet. Each one is an NFT you can hold, upgrade or sell.',
  'Unclaimed $BC belongs to the rig. Sell the rig and its unclaimed coins go with it.',
  'Half of the whole mining reserve is mined in the first 21 days. Then half of what is left, and so on.',
  '5% of the 21,000,000 supply, 1,050,000 BC, is mined by rig owners.',
  'Every buy and sell pays a 2% tax in WBTC to every wallet holding 2,100 $BC or more, automatically.',
  'The faucet gives 1 free $BC per person per day, and only one coin an hour across the whole network.',
  '1 $BC = 1 $BTC is a cultural meme, not a financial peg.',
  'A halving never touches existing balances. It only changes new faucet and mining rewards.',
  'Era III is Pizza Day: pizza giveaways and voluntary real-world $BC payment experiments.',
  'The network mines 500 blocks a day, shared by every rig online.',
]
let tipIndex = -1
function nextTip() { tipIndex = (tipIndex + 1) % TIPS.length; setText('tip-text', TIPS[tipIndex]) }
function setSoundUI() {
  const on = W.get().sound
  document.body.classList.toggle('sound-off', !on)
  setText('sound-check', on ? '✓' : '')
  $$('.tray-btn[data-act="sound"]').forEach((b) => b.setAttribute('aria-label', on ? 'Sounds on' : 'Sounds off'))
}

// ---------- scroll: tab spy, reveals, count-ups ----------
function initSpy() {
  const tabs = $$('.tabs .tab'), strip = $('.tabs')
  const byId = new Map(tabs.map((t) => [t.getAttribute('href').slice(1), t]))
  const pages = $$('.page[id]')
  let queued = false
  const update = () => {
    queued = false
    const line = innerHeight * .4
    const page = pages.filter((p) => p.getBoundingClientRect().top <= line).at(-1) ?? pages[0]
    const t = byId.get(page.id) ?? tabs.at(-1) // the finale belongs to the last tab
    if (t.getAttribute('aria-current') === 'true') return
    tabs.forEach((x) => x.removeAttribute('aria-current'))
    t.setAttribute('aria-current', 'true')
    if (strip.scrollWidth > strip.clientWidth) strip.scrollTo({ left: t.offsetLeft - 24, behavior: reduced.matches ? 'auto' : 'smooth' })
  }
  addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(update) } }, { passive: true })
  update()
}
function countUp(n) {
  const to = Number(n.dataset.count), dec = Number(n.dataset.dec || 0), suf = n.dataset.suffix || ''
  const fmt = (v) => v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf
  if (reduced.matches) { n.textContent = fmt(to); return }
  const t0 = performance.now()
  const step = (t) => {
    const p = Math.min(1, (t - t0) / 900)
    n.textContent = fmt(p < 1 ? to * (1 - (1 - p) ** 3) : to)
    if (p < 1) requestAnimationFrame(step)
  }
  requestAnimationFrame(step)
}
function initReveal() {
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (!en.isIntersecting) return
    en.target.classList.add('is-in')
    if (en.target.dataset.count) countUp(en.target)
    if (en.target.matches('[data-live="plan-text"]')) loadPlan()
    io.unobserve(en.target)
  }), { rootMargin: '0px 0px -10% 0px' })
  $$('[data-reveal], [data-live="emissions"], [data-count], [data-live="plan-text"]').forEach((n) => io.observe(n))
}
let planLoaded = false
async function loadPlan() {
  if (planLoaded) return
  planLoaded = true
  const pre = live('plan-text')[0]
  try {
    const r = await fetch('genesis-plan.txt')
    if (!r.ok) throw new Error(String(r.status))
    pre.textContent = await r.text()
  } catch {
    pre.textContent = 'genesis-plan.txt could not be loaded. Use the download link below.'
  }
}

// ---------- explorer, simulator ----------
const explorer = live('blocks')[0]
explorer?.addEventListener('click', (e) => { const tr = e.target.closest('tr[data-b]'); if (tr) U.selectBlock(+tr.dataset.b) })
explorer?.addEventListener('keydown', (e) => { const tr = e.target.closest('tr[data-b]'); if (tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); U.selectBlock(+tr.dataset.b) } })
function initSim() {
  const box = $('[data-live="sim"]')
  if (!box) return
  const v = (k) => Number(box.querySelector(`[data-sim="${k}"]`).value)
  const out = (k, t) => box.querySelectorAll(`[data-sim-out="${k}"]`).forEach((n) => { n.textContent = t })
  const usd = (n) => '$' + (n >= 100 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n >= 1 ? n.toFixed(2) : n.toPrecision(3))
  const MCAPS = [100_000, 1_000_000, 10_000_000, 100_000_000]
  const calc = () => {
    const era = v('era'), br = blockReward(era), rigs = v('miners'), power = v('power'), avg = v('avg')
    const kit = HARDWARE.find((h) => h.power === power)
    const share = power / ((rigs - 1) * avg + power)
    const each = br * share, day = each * MINING.blocksPerDay
    // everything still to be mined from the start of this era, at this share of the network
    const life = (MINING.reserve / 2 ** era) * share
    out('miners', `${rigs} of ${MINING.maxRigs}`); out('avg', `${avg.toFixed(2)}×`)
    out('block', `${each.toFixed(4)} BC`); out('day', `${num(day, 1)} BC`); out('week', `${num(day * 7, 0)} BC`)
    out('net', `${(br * MINING.blocksPerDay).toLocaleString('en-US')} BC`)
    out('share', `${(share * 100).toFixed(2)}%`); out('cost', `${num(kit.price)} BC`)
    out('life', `${num(life, 0)} BC`); out('ret', `${(life / kit.price).toFixed(2)}×`)
    const body = box.querySelector('[data-sim-out="mcap"]')
    if (body) body.innerHTML = MCAPS.map((m) => {
      const p = m / MINING.supply
      return `<tr><td>${usd(m)}</td><td class="r">${usd(p)}</td><td class="r">${usd(kit.price * p)}</td><td class="r">${usd(day * p)}</td><td class="r">${usd(life * p)}</td><td class="r">${usd(MINING.reserve * p)}</td></tr>`
    }).join('')
  }
  box.addEventListener('input', calc)
  calc()
}

// ---------- WBTC reflections calculator ----------
function initRefl() {
  const box = $('[data-live="refl"]')
  if (!box) return
  const v = (k) => Number(box.querySelector(`[data-refl="${k}"]`).value) || 0
  const out = (k, t) => box.querySelectorAll(`[data-refl-out="${k}"]`).forEach((n) => { n.textContent = t })
  const usd = (n) => '$' + (n >= 100 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n >= 1 ? n.toFixed(2) : n === 0 ? '0' : n.toPrecision(2))
  const TAX = 0.02, HOLDERS = MINING.supply - MINING.reserve, MIN_HOLD = MINING.supply / 10_000 // the token pays wallets from 0.01% of supply
  // the slider runs on a log scale from $10,000 to $50,000,000 a day
  const volume = (p) => { const x = 10_000 * (5000 ** (p / 100)); const mag = 10 ** Math.floor(Math.log10(x)); return Math.round(x / (mag / 20)) * (mag / 20) }
  const VOLUMES = [50_000, 250_000, 1_000_000, 5_000_000, 20_000_000]
  const calc = () => {
    const hold = Math.min(v('hold'), HOLDERS), mcap = v('mcap'), vol = volume(v('vol')), btc = Math.max(1, v('btc'))
    const earns = hold >= MIN_HOLD
    const share = earns ? hold / HOLDERS : 0, value = hold * (mcap / MINING.supply)
    out('min', earns ? '' : `WBTC rewards start at ${num(MIN_HOLD)} $BC. Add ${num(Math.ceil(MIN_HOLD - hold))} more to start earning.`)
    const day = vol * TAX * share
    out('vol', usd(vol)); out('share', `${(share * 100).toFixed(share < 0.001 ? 4 : 2)}%`); out('value', usd(value))
    out('pool', usd(vol * TAX)); out('day', usd(day)); out('week', usd(day * 7)); out('month', usd(day * 30))
    out('btc', `${((day * 30) / btc).toFixed(5)} WBTC`)
    out('apr', value > 0 ? `${Math.round(((day * 365) / value) * 100).toLocaleString('en-US')}%` : 'n/a')
    const body = box.querySelector('[data-refl-out="table"]')
    body.innerHTML = VOLUMES.map((x) => {
      const d = x * TAX * share
      return `<tr><td>${usd(x)}</td><td class="r">${usd(x * TAX)}</td><td class="r">${usd(d)}</td><td class="r">${usd(d * 30)}</td><td class="r">${((d * 30) / btc).toFixed(5)} WBTC</td></tr>`
    }).join('')
  }
  box.addEventListener('input', calc)
  calc()
}

// ---------- splash = loader, once per session ----------
function splash() {
  return new Promise((done) => {
    if (session('bc-splash')) return done(false)
    session('bc-splash', '1')
    const s = live('splash')[0], bar = live('splash-bar')[0]
    const msgs = ['Loading addresses…', 'Loading block index…', 'Loading wallet…', 'Done loading']
    let i = 0
    s.hidden = false
    const finish = () => {
      clearInterval(timer)
      s.classList.add('is-leaving')
      setTimeout(() => { s.hidden = true; s.classList.remove('is-leaving') }, 260)
      done(true)
    }
    const timer = setInterval(() => {
      i += 1
      if (i >= msgs.length) return finish()
      setText('splash-msg', msgs[i])
      bar.style.setProperty('--v', `${((i + 1) / msgs.length) * 100}%`)
    }, reduced.matches ? 250 : 400)
    s.addEventListener('pointerdown', finish, { once: true })
  })
}

// ---------- boot ----------
function measureChrome() {
  document.documentElement.style.setProperty('--chrome-h', `${$('.chrome').offsetHeight}px`)
  document.documentElement.style.setProperty('--tabs-h', `${$('.tabs').offsetHeight}px`)
}
function boot() {
  measureChrome()
  addEventListener('resize', measureChrome)
  diskPie(live('pie')[0])
  eraColumns(live('era-chart')[0])
  cumulative(live('cum-chart')[0])
  emissions(live('emissions')[0], W.height())
  U.markRowsSeen()
  W.tick()
  U.renderEra(false)
  U.renderMining()
  U.renderBlock()
  U.renderClock()
  setSoundUI()
  newCaptcha()
  initLive({ goTo, openDlg, closeDlg })
  initSpy()
  initReveal()
  initSim()
  initRefl()
  const tipsBox = $('[data-act="tips-startup"]')
  if (tipsBox) tipsBox.checked = W.get().tips
  setInterval(loop, 250)
  // the testnet clock stands still while the tab is hidden or closed
  document.addEventListener('visibilitychange', () => { if (document.hidden) W.pause(); else { W.resume(); loop() } })
  addEventListener('pagehide', W.pause)
  splash().then((fresh) => {
    if (W.restarted) balloon('A new testnet season', 'Your last run reached the end of the Genesis Season, so the testnet started over: Era I, block 18.', { icon: 'i-halving' })
    else if (fresh && Live.enabled) balloon('Welcome back. You missed 2009.', 'Connect your wallet, burn $BC for a mining rig in the Mining tab, and it starts mining on its own.', { ms: 9000 })
    else if (fresh) balloon('Welcome back. You missed 2009.', `Your testnet wallet holds ${num(MINING.starter)} test BC. Burn some for a mining rig in the Mining tab, then start mining.`, { ms: 9000 })
    if (W.get().tips) setTimeout(() => actions.tip(), 1200)
  })
}
boot()
