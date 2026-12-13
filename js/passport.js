// passport.js - the conversion artifact: your testnet run as a 2009 "Properties" window, saved as PNG.
import * as W from './wallet.js'
import { STAMPS, memberNo, eraOf, ERAS } from './chain.js'

const UI = 'Tahoma, Verdana, "DejaVu Sans", sans-serif'
const CAP = '"Trebuchet MS", Tahoma, sans-serif'
const STAMP_INFO = [['i-block', 'First Block'], ['i-gpu', 'First Week'], ['i-clock', 'Proof of Time'], ['i-farm', 'Industrial Miner'], ['i-award', 'Mining Legend'], ['i-asic', 'Halving Veteran']]

async function icon(id, size) {
  const sprite = document.querySelector('svg.sprite')
  const vb = document.getElementById(id).getAttribute('viewBox')
  const [, , w, h] = vb.split(/\s+/).map(Number)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="${vb}">${sprite.innerHTML}<use href="#${id}" xlink:href="#${id}" width="${w}" height="${h}"/></svg>`
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await img.decode()
  return img
}

const grad = (g, y0, y1, stops) => { const lg = g.createLinearGradient(0, y0, 0, y1); stops.forEach(([o, c]) => lg.addColorStop(o, c)); return lg }

export async function savePassport() {
  const st = W.get()
  const kit = W.rig() ?? { name: 'No rig yet', power: 0 }
  const member = memberNo(st.address)
  const S = 2, Wd = 660, Ht = 440
  const cv = Object.assign(document.createElement('canvas'), { width: Wd * S, height: Ht * S })
  const g = cv.getContext('2d')
  g.scale(S, S)

  // a slice of the Era I desktop
  const bg = g.createRadialGradient(120, 0, 40, 200, 120, 620)
  bg.addColorStop(0, '#3E6BA8'); bg.addColorStop(.5, '#234677'); bg.addColorStop(1, '#142B4E')
  g.fillStyle = bg; g.fillRect(0, 0, Wd, Ht)

  // window frame + title bar
  const x = 26, y = 22, w = Wd - 52, h = Ht - 44
  g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(x + 4, y + 8, w, h)
  g.fillStyle = '#E6E5EB'; g.strokeStyle = '#85859A'; g.lineWidth = 1
  g.beginPath(); g.roundRect(x, y, w, h, [8, 8, 0, 0]); g.fill(); g.stroke()
  g.fillStyle = grad(g, y, y + 30, [[0, '#FFFFFF'], [.45, '#E9E9EF'], [1, '#D2D2DC']])
  g.beginPath(); g.roundRect(x, y, w, 30, [8, 8, 0, 0]); g.fill(); g.stroke()
  const icons = Object.fromEntries(await Promise.all(['i-coin', 'i-passport', 'i-lock', ...STAMP_INFO.map(([id]) => id)].map(async (id) => [id, await icon(id, 96)])))
  g.drawImage(icons['i-passport'], x + 9, y + 7, 16, 16)
  g.fillStyle = '#111'; g.font = `700 14px ${CAP}`; g.fillText('Mining Passport Properties', x + 32, y + 20)

  // inner page
  const px = x + 10, py = y + 40, pw = w - 20, ph = h - 52
  g.fillStyle = '#FCFCFE'; g.strokeStyle = '#919B9C'; g.fillRect(px, py, pw, ph); g.strokeRect(px + .5, py + .5, pw, ph)
  g.drawImage(icons['i-coin'], px + 16, py + 14, 54, 54)
  g.fillStyle = '#55555F'; g.font = `11px ${UI}`; g.fillText('THE $BC NETWORK · GENESIS EDITION', px + 82, py + 28)
  g.fillStyle = '#000'; g.font = `700 24px ${CAP}`; g.fillText('MINING PASSPORT', px + 82, py + 52)
  g.font = `13px ${UI}`; g.fillText(`Member ${member}`, px + 82, py + 70)
  g.textAlign = 'right'; g.fillStyle = '#55555F'; g.fillText(ERAS[Math.min(eraOf(W.height()), 6)].name + ' · testnet', px + pw - 16, py + 28); g.textAlign = 'left'
  g.strokeStyle = '#D5D4DE'; g.beginPath(); g.moveTo(px + 14, py + 84.5); g.lineTo(px + pw - 14, py + 84.5); g.stroke()

  const kv = [['Address', st.address], ['Days mined', `${st.sessions} / 147`], ['Hardware', `${kit.name} · ${kit.power.toFixed(2)}×`], ['Balance', `${W.balance().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} BC (testnet)`]]
  kv.forEach(([k, v], i) => { g.fillStyle = '#55555F'; g.font = `12px ${UI}`; g.fillText(k, px + 16, py + 106 + i * 19); g.fillStyle = '#000'; g.fillText(v, px + 92, py + 106 + i * 19) })

  // XP progress bar
  const bx = px + 16, by = py + 178, bw = pw - 32, bh = 14
  g.fillStyle = '#fff'; g.strokeStyle = '#6E6E80'; g.beginPath(); g.roundRect(bx, by, bw, bh, 3); g.fill(); g.stroke()
  const fillW = Math.round(((bw - 4) * Math.min(st.sessions, 147)) / 147)
  g.fillStyle = grad(g, by, by + bh, [[0, '#ACEDAD'], [.45, '#4AD94D'], [.55, '#36D33A'], [1, '#ACEDAD']])
  for (let cx = bx + 2; cx < bx + 2 + fillW; cx += 10) g.fillRect(cx, by + 2, Math.min(8, bx + 2 + fillW - cx), bh - 4)

  // six unlocks
  const tw = (pw - 32 - 5 * 8) / 6
  STAMP_INFO.forEach(([id, label], i) => {
    const on = st.sessions >= STAMPS[i]
    const tx = px + 16 + i * (tw + 8), ty = py + 204
    g.fillStyle = on ? '#FFF9E6' : '#fff'; g.strokeStyle = on ? '#E5B85A' : '#C9C8D3'
    g.beginPath(); g.roundRect(tx, ty, tw, 84, 3); g.fill(); g.stroke()
    g.save(); if (!on) { g.globalAlpha = .4; g.filter = 'grayscale(1)' }
    g.drawImage(icons[id], tx + tw / 2 - 18, ty + 10, 36, 36); g.restore()
    if (!on) g.drawImage(icons['i-lock'], tx + tw - 20, ty + 5, 15, 15)
    g.fillStyle = on ? '#000' : '#8A8A96'; g.font = `11px ${UI}`; g.textAlign = 'center'
    g.fillText(label, tx + tw / 2, ty + 62); g.fillStyle = '#8A8A96'; g.font = `10px ${UI}`; g.fillText(`${STAMPS[i]} session${STAMPS[i] > 1 ? 's' : ''}`, tx + tw / 2, ty + 76)
    g.textAlign = 'left'
  })
  g.fillStyle = '#33333F'; g.font = `italic 13px ${CAP}`; g.textAlign = 'center'
  g.fillText('History belongs to those who participate.', px + pw / 2, py + 312)
  g.fillStyle = '#8A8A96'; g.font = `10px ${UI}`
  g.fillText('BC Core v0.1.0 · testnet preview · 1 $BC = 1 $BTC is a cultural meme, not a financial peg.', px + pw / 2, py + 334)
  g.textAlign = 'left'

  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'))
  const name = `bc-passport-${member.slice(1)}.png`
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name })
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 4000)
  return name
}
