// charts.js - period graphs drawn as SVG: Task Manager traces, an XP disk pie, Office-2003 charts.
import { ERAS, seasonTotals, blockReward } from './chain.js'
import { CONFIG } from './config.js'
const LIVE = /^0x[0-9a-fA-F]{40}$/.test(CONFIG.mining || '')

const NS = 'http://www.w3.org/2000/svg'
const el = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag)
  Object.entries(attrs).forEach(([k, v]) => n.setAttribute(k, v))
  if (text !== undefined) n.textContent = text
  return n
}
const fill = (svg, nodes) => svg.replaceChildren(...nodes)

// ---- Task Manager: scrolling green grid with one or two traces ----
export function taskGraph(svg, series, offset) {
  const W = 300, H = 96, step = W / 29
  const grid = []
  for (let x = W - ((offset * step) % 24); x > 0; x -= 24) grid.push(el('line', { class: 'grid', x1: x, y1: 0, x2: x, y2: H }))
  for (let y = 12; y < H; y += 24) grid.push(el('line', { class: 'grid', x1: 0, y1: y, x2: W, y2: y }))
  const lines = series.map(({ data, lo, hi, cls }) => {
    const pts = data.map((v, i) => `${(W - (data.length - 1 - i) * step).toFixed(1)},${(H - 6 - ((v - lo) / (hi - lo || 1)) * (H - 14)).toFixed(1)}`)
    return el('polyline', { class: cls, points: pts.join(' ') })
  })
  fill(svg, [...grid, ...lines])
}

// ---- Halving: the reward steps down over 147 days, with "testnet is here" ----
export function emissions(svg, day) {
  const X = (d) => 34 + (d / 147) * 276, Y = (v) => 128 - (v / 50) * 112
  const nodes = []
  for (let v = 0; v <= 50; v += 10) {
    nodes.push(el('line', { class: 'grid', x1: 34, y1: Y(v), x2: 310, y2: Y(v) }))
    nodes.push(el('text', { x: 28, y: Y(v) + 3, 'text-anchor': 'end' }, v))
  }
  for (let d = 0; d <= 147; d += 21) {
    nodes.push(el('line', { class: 'grid', x1: X(d), y1: 16, x2: X(d), y2: 128 }))
    nodes.push(el('text', { x: X(d), y: 141, 'text-anchor': 'middle' }, d))
  }
  let path = `M${X(0)} ${Y(50)}`
  ERAS.forEach((_, e) => { path += ` H${X((e + 1) * 21)}` + (e < 6 ? ` V${Y(blockReward(e + 1))}` : '') })
  nodes.push(el('path', { class: 'line draw', d: path, 'stroke-width': 2 }))
  nodes.push(el('line', { class: 'marker', 'data-marker': '', x1: X(day), y1: 14, x2: X(day), y2: 128 }))
  nodes.push(el('text', { 'data-marker-label': '', x: Math.min(X(day) + 4, 262), y: 24 }, LIVE ? 'today' : 'testnet'))
  fill(svg, nodes)
}
export function moveMarker(svg, day) {
  const x = 34 + (Math.min(day, 147) / 147) * 276
  svg.querySelector('[data-marker]')?.setAttribute('x1', x)
  svg.querySelector('[data-marker]')?.setAttribute('x2', x)
  svg.querySelector('[data-marker-label]')?.setAttribute('x', Math.min(x + 4, 262))
}

// ---- XP "Local Disk Properties" pie: 94.98% public, 5% mining reserve (the 0.02% faucet reserve is too thin to draw) ----
export function diskPie(svg) {
  const cx = 110, cy = 54, rx = 100, ry = 44, depth = 22
  const pt = (a, dy = 0) => `${(cx + rx * Math.cos(a)).toFixed(2)},${(cy + ry * Math.sin(a) + dy).toFixed(2)}`
  const a0 = 0.35, a1 = a0 + 2 * Math.PI * 0.05 // the 5% wedge sits front-right, so its edge shows
  // side band of the cylinder: only angles 0..π (the lower half of the ellipse) face the viewer
  const side = (from, to, color) => el('path', { d: `M${pt(from)} A${rx} ${ry} 0 0 1 ${pt(to)} L${pt(to, depth)} A${rx} ${ry} 0 0 0 ${pt(from, depth)} Z`, fill: color, stroke: '#000', 'stroke-width': .6 })
  const nodes = [
    side(0, a0, '#00008B'),
    side(a0, a1, '#8B008B'),
    side(a1, Math.PI, '#00008B'),
    el('ellipse', { cx, cy, rx, ry, fill: '#3355FF', stroke: '#000', 'stroke-width': .6 }),
    el('path', { class: 'sl', d: `M${cx},${cy} L${pt(a0)} A${rx} ${ry} 0 0 1 ${pt(a1)} Z`, fill: '#FF33FF', stroke: '#000', 'stroke-width': .6 }),
  ]
  fill(svg, nodes)
}

// ---- Office 2003 charts: gray plot area, black gridlines, classic series colours ----
function frame(max, ticks, xLabels, fmt) {
  const L = 52, R = 250, T = 14, B = 186
  const nodes = [el('rect', { x: L, y: T, width: R - L, height: B - T, fill: '#C0C0C0', stroke: '#808080' })]
  for (let i = 0; i <= ticks; i++) {
    const y = B - (i / ticks) * (B - T)
    nodes.push(el('line', { x1: L, y1: y, x2: R, y2: y, stroke: '#000', 'stroke-width': .5 }))
    nodes.push(el('text', { x: L - 4, y: y + 3, 'text-anchor': 'end' }, fmt((max * i) / ticks)))
  }
  xLabels.forEach((t, i) => nodes.push(el('text', { x: L + ((i + .5) / xLabels.length) * (R - L), y: B + 13, 'text-anchor': 'middle' }, t)))
  return { nodes, L, R, T, B }
}
const legend = (items, x = 258, y = 70) => {
  const g = [el('rect', { x, y, width: 78, height: items.length * 16 + 8, fill: '#fff', stroke: '#000', 'stroke-width': .6 })]
  items.forEach(([label, color], i) => {
    g.push(el('rect', { x: x + 6, y: y + 8 + i * 16, width: 8, height: 8, fill: color, stroke: '#000', 'stroke-width': .5 }))
    g.push(el('text', { x: x + 18, y: y + 15 + i * 16 }, label))
  })
  return g
}
const k = (v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)

export function eraColumns(svg) {
  const { eras } = seasonTotals()
  const MAX = 600_000
  const f = frame(MAX, 4, ERAS.map((e) => e.n), k)
  const slot = (f.R - f.L) / eras.length, bw = slot * .6
  const bars = eras.map((e, i) => {
    const x = f.L + i * slot + slot * .2
    const hM = (e.mining / MAX) * (f.B - f.T)
    return el('rect', { class: 'col', x, y: f.B - hM, width: bw, height: Math.max(hM, .5), fill: '#9999FF', stroke: '#000', 'stroke-width': .5 })
  })
  fill(svg, [...f.nodes, ...bars, el('text', { x: 151, y: 214, 'text-anchor': 'middle' }, 'Era'), ...legend([['Mined', '#9999FF']])])
}

export function cumulative(svg) {
  const { eras } = seasonTotals()
  const MAX = 1_200_000
  const weeks = [0, 3, 6, 9, 12, 15, 18, 21]
  const acc = weeks.map((_, i) => eras.slice(0, i).reduce((s, e) => s + e.mining, 0))
  const f = frame(MAX, 4, weeks.map(String), k)
  const X = (i) => f.L + ((i + .5) / weeks.length) * (f.R - f.L), Y = (v) => f.B - (v / MAX) * (f.B - f.T)
  const reserve = el('line', { x1: f.L, y1: Y(1_050_000), x2: f.R, y2: Y(1_050_000), stroke: '#FF00FF', 'stroke-width': 1.5, 'stroke-dasharray': '4 3' })
  const lines = [
    el('polyline', { class: 'draw', points: acc.map((a, i) => `${X(i)},${Y(a)}`).join(' '), fill: 'none', stroke: '#000080', 'stroke-width': 2 }),
    ...acc.map((a, i) => el('rect', { x: X(i) - 3, y: Y(a) - 3, width: 6, height: 6, fill: '#000080', stroke: '#000', 'stroke-width': .4, transform: `rotate(45 ${X(i)} ${Y(a)})` })),
  ]
  fill(svg, [...f.nodes, reserve, ...lines, el('text', { x: 151, y: 214, 'text-anchor': 'middle' }, 'Weeks after launch'), ...legend([['Mined', '#000080'], ['Reserve', '#FF00FF']])])
}
