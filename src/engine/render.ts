import { pose, zoneActive, zoneCenter } from './animation.ts'
import type { EffectLayer } from './effects.ts'
import { MIN_POSE_INTERVAL_MS } from './pace.ts'
import { svgTransform, type PictureTransform, type Size } from './transform.ts'
import type { Animation, Difference, ImagePatch, Level } from './types.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'

export interface Picture {
  svg: SVGSVGElement
  marks: SVGGElement
  /** Animated groups of this picture and their animations. */
  animated: { el: SVGGElement; animation: Animation }[]
  /** Animations by id, for zones that follow animated objects. */
  animations: Map<string, Animation>
  /** Marks (found circles, hint) that stay on a difference zone; moved along with moving zones. */
  zoneMarks: ZoneMark[]
  /** Animation time of the poses drawn now (NaN before the first) and when they were drawn (`performance.now()`). */
  posedT: number
  posedAt: number
  /** How many times the poses were drawn: the developer's frame meter (`FpsMeter`) shows it per second. */
  poses: number
}

interface ZoneMark {
  el: SVGCircleElement
  index: number
  /** Offset of the mark center from the zone center. */
  dx: number
  dy: number
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const node = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

/**
 * `transform` mirrors or turns the content inside the svg (picture B of late levels, the far player's copy
 * in a face-to-face duel); marks are drawn in scene coordinates inside it, so they turn along. The viewBox
 * (zoom) is in shown coordinates, so the board turns tap points back itself. `extras`: with the extra
 * objects of normal mode (`Level.extras`).
 */
export function createPicture(level: Level, variant: 0 | 1, transform: PictureTransform = 'none', extras = false): Picture {
  const { w, h } = level.viewBox
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'ke-picture' })
  svg.style.userSelect = 'none'
  // Scene and marks in one group that carries the turn, so it can change while the level is played.
  const content = el('g', {})

  const scene = el('g', {})
  let animations: Animation[] = []
  /** A pixel picture still downloading: a spinner in its place, over everything, until it has loaded. */
  let loader: SVGGElement | undefined
  if (level.kind === 'svg' && level.build) {
    const built = level.build(variant, variant, extras)
    scene.innerHTML = built.svg
    animations = built.animations
  } else {
    loader = imageLayers(scene, pictureLayers(level, variant), w, h)
    // The key as its own layer (the pictures are drawn without it), taken off like a drawn scene's key.
    const key = level.secret?.image
    if (key && (level.secret?.on === 'both' || variant === 1)) {
      const group = el('g', { 'data-secret': '' })
      group.append(el('image', { href: imageUrl(key.href), x: key.x, y: key.y, width: key.w, height: key.h }))
      scene.append(group)
    }
  }

  const marks = el('g', { 'pointer-events': 'none' })
  // The scene clipped to its own box (a nested svg clips by default): a screen wider or taller than the scene shows
  // the letterbox around it, not what a drawn scene reaches past its edges (a wider sky, a tree cut by the edge).
  const frame = el('svg', { x: 0, y: 0, width: w, height: h })
  frame.append(scene)
  content.append(frame, marks)
  svg.append(content)
  if (loader) svg.append(loader)
  const picture: Picture = {
    svg,
    marks,
    animated: animatedGroups(scene, animations),
    animations: new Map(animations.map((a) => [a.id, a])),
    zoneMarks: [],
    posedT: NaN,
    posedAt: -Infinity,
    poses: 0,
  }
  turnPicture(picture, transform, level.viewBox)
  return picture
}

const imageUrl = (href: string) => import.meta.env.BASE_URL + href

/**
 * Lays the pixel layers into `scene` and returns the spinner that covers the picture until every layer has loaded
 * (or failed), or nothing without layers. Picture B may be A with cut-outs of B over it: the spinner stays until all
 * are in, or B would show as A.
 */
function imageLayers(scene: SVGGElement, layers: ImagePatch[], w: number, h: number): SVGGElement | undefined {
  if (!layers.length) return undefined
  const images = layers.map((p) => el('image', { href: imageUrl(p.href), x: p.x, y: p.y, width: p.w, height: p.h }))
  scene.append(...images)
  const loader = loadingSpinner(w, h)
  let pending = images.length
  const done = () => --pending === 0 && loader.remove()
  for (const image of images) {
    image.addEventListener('load', done, { once: true })
    image.addEventListener('error', done, { once: true })
  }
  return loader
}

/** The pixel layers of picture `variant` of an image level: the whole picture, for B with its cut-outs over it. */
function pictureLayers(level: Level, variant: 0 | 1): ImagePatch[] {
  const href = variant === 0 ? level.imageA : level.imageB
  if (!href) return []
  const { w, h } = level.viewBox
  return [{ href, x: 0, y: 0, w, h }, ...(variant === 1 ? (level.patchesB ?? []) : [])]
}

/**
 * The URLs of every image a picture level shows (`createPicture`): both pictures, B's cut-outs and the key image;
 * none for a drawn scene. What services/images.ts `preloadPictures` gets ready before the level opens.
 */
export function pictureFiles(level: Level): string[] {
  const hrefs = [...pictureLayers(level, 0), ...pictureLayers(level, 1)].map((p) => p.href)
  if (level.secret?.image) hrefs.push(level.secret.image.href)
  return [...new Set(hrefs)].map(imageUrl)
}

/**
 * The place of a pixel picture while it downloads (the 3D pictures are large): a soft panel with a turning ring in
 * the middle, in the UI's colour tokens, drawn in the picture's own w × h units. SMIL turns it, no script needed.
 * The ring shows only after a moment, so a picture that is in at once (preloaded) does not flash it.
 */
function loadingSpinner(w: number, h: number): SVGGElement {
  const r = Math.min(w, h) * 0.06
  const g = el('g', { 'pointer-events': 'none' })
  const panel = el('rect', { width: w, height: h })
  panel.style.fill = 'var(--soft)'
  const track = el('circle', { cx: w / 2, cy: h / 2, r, fill: 'none', 'stroke-width': r * 0.24, 'stroke-opacity': 0.25 })
  track.style.stroke = 'var(--muted)'
  const arc = el('circle', {
    cx: w / 2,
    cy: h / 2,
    r,
    fill: 'none',
    'stroke-width': r * 0.24,
    'stroke-linecap': 'round',
    'stroke-dasharray': `${r * 1.6} ${r * 5}`,
  })
  arc.style.stroke = 'var(--accent)'
  arc.append(el('animateTransform', { attributeName: 'transform', type: 'rotate', from: `0 ${w / 2} ${h / 2}`, to: `360 ${w / 2} ${h / 2}`, dur: '0.9s', repeatCount: 'indefinite' }))
  const ring = el('g', { opacity: 0 })
  ring.append(track, arc, el('set', { attributeName: 'opacity', to: 1, begin: '0.3s' }))
  g.append(panel, ring)
  return g
}

/** Shows a picture of `createPicture` another way: its scene and marks turn together (the viewBox is the zoom's). */
export function turnPicture(p: Picture, transform: PictureTransform, size: Size): void {
  const content = p.marks.parentElement!
  const turn = svgTransform(transform, size)
  if (turn) content.setAttribute('transform', turn)
  else content.removeAttribute('transform')
}

/**
 * A single picture from the source of an SVG file (the "find the odd one out" mode), viewBox = its
 * w × h pixels; its `data-anim` groups move with `animations`. The files are the app's own assets.
 */
export function createSvgPicture(source: string, w: number, h: number, animations: Animation[]): Picture {
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'ke-picture' })
  svg.style.userSelect = 'none'
  const scene = el('g', {})
  const file = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  scene.append(...[...file.childNodes].map((n) => document.importNode(n, true)))
  const marks = el('g', { 'pointer-events': 'none' })
  svg.append(scene, marks)
  return {
    svg,
    marks,
    animated: animatedGroups(scene, animations),
    animations: new Map(animations.map((a) => [a.id, a])),
    zoneMarks: [],
    posedT: NaN,
    posedAt: -Infinity,
    poses: 0,
  }
}

/**
 * A still pixel picture of w × h (`href` relative to the app base), e.g. the 3D picture of a "find the odd one out"
 * era: a spinner covers it until it has loaded; no animations.
 */
export function createImagePicture(href: string, w: number, h: number): Picture {
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, class: 'ke-picture' })
  svg.style.userSelect = 'none'
  const scene = el('g', {})
  const loader = imageLayers(scene, [{ href, x: 0, y: 0, w, h }], w, h)
  const marks = el('g', { 'pointer-events': 'none' })
  svg.append(scene, marks)
  if (loader) svg.append(loader)
  return { svg, marks, animated: [], animations: new Map(), zoneMarks: [], posedT: NaN, posedAt: -Infinity, poses: 0 }
}

/** The `data-anim` groups of a scene that have an animation (matched by key). */
function animatedGroups(scene: SVGGElement, animations: Animation[]) {
  const byKey = new Map(animations.map((a) => [a.key, a]))
  return [...scene.querySelectorAll<SVGGElement>('[data-anim]')].flatMap((g) => {
    const animation = byKey.get(g.dataset.anim!)
    return animation ? [{ el: g, animation }] : []
  })
}

/** Zones of a picture at animation time t (animated zones follow their objects). */
export function zonesAt(p: Picture, differences: Difference[], t: number) {
  return differences.map((d) => ({ ...zoneCenter(d, p.animations, t), r: d.r }))
}

/** Zones a tap can hit at time t: a cartoon's event difference off screen has radius 0 (`hitTest` skips it). */
export function tapZonesAt(p: Picture, differences: Difference[], t: number) {
  return zonesAt(p, differences, t).map((z, i) => (zoneActive(differences[i], t) ? z : { ...z, r: 0 }))
}


/**
 * Applies animation poses and moves the marks of moving zones. Does nothing when time stands still
 * (paused, "stop motion") or when the last poses are more recent than `minInterval` (default `MIN_POSE_INTERVAL_MS`;
 * a cartoon keeps its own pace, engine/cartoon.ts).
 */
export function animatePicture(p: Picture, differences: Difference[], t: number, minInterval = MIN_POSE_INTERVAL_MS): void {
  const now = performance.now()
  if (t === p.posedT || now - p.posedAt < minInterval) return
  p.posedT = t
  p.posedAt = now
  p.poses++
  for (const { el, animation } of p.animated) {
    const { matrix, opacity, fill } = pose(animation, t)
    if (matrix) el.setAttribute('transform', `matrix(${matrix.join(' ')})`)
    if (opacity !== undefined) el.setAttribute('opacity', String(opacity))
    if (fill) el.setAttribute('fill', fill)
  }
  for (const m of p.zoneMarks) {
    if (differences[m.index].animatedId === undefined) continue
    const c = zoneCenter(differences[m.index], p.animations, t)
    m.el.setAttribute('cx', String(c.x + m.dx))
    m.el.setAttribute('cy', String(c.y + m.dy))
  }
}

/** Converts client (screen) coordinates to the picture's viewBox coordinates. */
export function toViewBox(svg: SVGSVGElement, clientX: number, clientY: number) {
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  return new DOMPoint(clientX, clientY).matrixTransform(ctm.inverse())
}

type Zone = { x: number; y: number; r: number }

function addZoneMark(p: Picture, index: number, zone: Zone, attrs: Record<string, string | number>, dx = 0, dy = 0) {
  const mark = el('circle', {
    cx: zone.x + dx,
    cy: zone.y + dy,
    fill: 'none',
    'vector-effect': 'non-scaling-stroke',
    ...attrs,
  })
  p.zoneMarks.push({ el: mark, index, dx, dy })
  p.marks.append(mark)
  return mark
}

/**
 * Green by default; in a match, the color of the player who found it. The circle stays on the zone, following it
 * (`zoneMarks`); it shows once the find's effect (`EffectLayer.found`: it springs open, a glow and a wave spread out
 * of it, sparks fly off) has played, at once if the picture is not on screen.
 */
export function addFoundMark(p: Picture, index: number, zone: Zone, effects: EffectLayer, color = '#22c55e'): void {
  const mark = addZoneMark(p, index, zone, { r: zone.r, stroke: color, 'stroke-width': 4, opacity: 0 })
  const show = () => mark.removeAttribute('opacity')
  const played = effects.found(p.svg, p.marks, zone, color)
  if (played) played.then(show)
  else show()
}

/** Development tool: red circle exactly on the zone (drawn under a later found mark). */
export function addRevealMark(p: Picture, index: number, zone: Zone): void {
  addZoneMark(p, index, zone, { r: zone.r, stroke: '#ef4444', 'stroke-width': 3 })
}

/** Dashed circle of radius r·HINT_SCALE around the zone; (dx, dy) shifts it so the zone is not at its center. */
export const HINT_SCALE = 2.2

export function addHintMark(p: Picture, index: number, zone: Zone, dx: number, dy: number): void {
  const mark = addZoneMark(
    p,
    index,
    zone,
    { r: zone.r * HINT_SCALE, stroke: '#ff7a00', 'stroke-width': 3, 'stroke-dasharray': '10 7', class: 'ke-hint' },
    dx,
    dy,
  )
  mark.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 })
}

export function removeHintMarks(p: Picture): void {
  p.zoneMarks = p.zoneMarks.filter((m) => {
    if (!m.el.classList.contains('ke-hint')) return true
    m.el.remove()
    return false
  })
}

/** A miss at scene point (x, y) of the picture: `EffectLayer.miss`, nothing stays. */
export function addMissMark(p: Picture, x: number, y: number, effects: EffectLayer): void {
  effects.miss(p.svg, p.marks, x, y)
}

/**
 * Takes the hidden key off the picture. `animate`: it grows with a golden shine, rises and fades out
 * (the key just found); otherwise it is gone at once (collected on an earlier visit).
 */
export function takeSecret(p: Picture, secret: Zone, animate: boolean): void {
  const key = p.svg.querySelector<SVGGElement>('[data-secret]')
  if (!key) return
  if (!animate) {
    key.remove()
    return
  }
  const shine = el('circle', { cx: secret.x, cy: secret.y, r: secret.r, fill: '#ffe27a', 'fill-opacity': 0.75 })
  p.marks.append(shine)
  shine.style.transformBox = 'fill-box'
  shine.style.transformOrigin = 'center'
  shine
    .animate([{ transform: 'scale(0.3)', opacity: 1 }, { transform: 'scale(2.2)', opacity: 0 }], { duration: 700, easing: 'ease-out' })
    .finished.then(() => shine.remove(), () => shine.remove())
  // The key's own transform places it; the animation scales and lifts the wrapping group.
  const wrap = el('g', {})
  key.replaceWith(wrap)
  wrap.append(key)
  wrap.style.transformBox = 'fill-box'
  wrap.style.transformOrigin = 'center'
  wrap
    .animate(
      [
        { transform: 'translateY(0) scale(1)', opacity: 1 },
        { transform: 'translateY(-6px) scale(1.8)', opacity: 1, offset: 0.35 },
        { transform: `translateY(-${secret.r * 4}px) scale(1.2)`, opacity: 0 },
      ],
      { duration: 900, easing: 'ease-in' },
    )
    .finished.then(() => wrap.remove(), () => wrap.remove())
}
