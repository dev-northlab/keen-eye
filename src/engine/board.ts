import { EffectLayer } from './effects.ts'
import { DOUBLE_TAP_MS, Gestures } from './gestures.ts'
import {
  addFoundMark,
  addHintMark,
  addMissMark,
  addRevealMark,
  animatePicture,
  createPicture,
  HINT_SCALE,
  removeHintMarks,
  takeSecret,
  tapZonesAt,
  toViewBox,
  turnPicture,
  zonesAt,
  type Picture,
} from './render.ts'
import { PoseRate } from './pace.ts'
import { hitTest } from './rules.ts'
import { combineTransforms, inverseTransformPoint, type PictureTransform } from './transform.ts'
import type { Level } from './types.ts'
import { Viewport } from './zoom.ts'

/** Double tap zoom factor. */
const DOUBLE_TAP_SCALE = 2

/** A tap on picture 0 (A) or 1 (B) at scene point (x, y). */
export interface Tap {
  picture: 0 | 1
  x: number
  y: number
  /** performance.now() of the tap: a miss is reported later (it may be the start of a double tap). */
  time: number
}

export interface BoardOptions {
  /** Pinch, pan, wheel and double tap zoom (default true). Without it every finger taps on its own. */
  zoom?: boolean
  /** Content turned by 180°: the far player's copy in a face-to-face duel. */
  flipped?: boolean
  /** Picture B shown mirrored or turned (`Level.transformB`, single player only); taps are turned back. */
  transformB?: PictureTransform
  onZoom?: (scale: number) => void
  /** A tap on the level's hidden key: never a hit or a miss; the scene decides whether to `takeSecret()`. */
  onSecret?: (tap: Tap) => void
  /** The key was collected on an earlier visit: it is not shown and its place taps like any other. */
  secretTaken?: boolean
  /** Draw the extra objects of normal mode (`Level.extras`). */
  extras?: boolean
  /** A zoom animation started: the scene's loop must run frames again (`FrameLoop.wake`). */
  onAnimate?: () => void
}

/** What a single player scene needs of its pictures: a `Board`, or a cartoon's `CartoonBoard` (engine/cartoon.ts). */
export type SceneBoard = Pick<
  Board,
  'pose' | 'markFound' | 'markMiss' | 'showHint' | 'hinting' | 'reveal' | 'takeSecret' | 'resetZoom' | 'destroy' | 'setTransformB' | 'animated' | 'zooming' | 'poses'
>

/** Index of a random unfound difference, or -1 when all are found. */
export function randomUnfound(found: boolean[]): number {
  const unfound = found.flatMap((f, i) => (f ? [] : [i]))
  return unfound.length ? unfound[Math.floor(Math.random() * unfound.length)] : -1
}

/**
 * One pair of pictures A and B in `container`: renders and poses them, zooms and
 * pans them together and turns taps into hits (zone index) or misses (-1) for
 * `onTap`. No game rules: the scene decides what a tap means and which marks to draw.
 */
export class Board {
  private readonly level: Level
  private readonly onTap: (hit: number, tap: Tap) => void
  private readonly zoom: boolean
  /** How each picture shows the scene: B of late levels mirrored or turned, a duel's far copy turned. */
  private readonly transforms: [PictureTransform, PictureTransform]
  /** A duel's far copy turned ('rotate-180'), else 'none'; on top of `transformB`. */
  private readonly turn: PictureTransform
  private readonly pictures: Picture[]
  private readonly viewport: Viewport
  private readonly gestures: Gestures
  /** The effects of taps, over the pictures. */
  private readonly effects: EffectLayer
  private readonly onSecret?: (tap: Tap) => void
  private readonly onAnimate?: () => void
  /** The hidden key is still on the pictures. */
  private secretLeft: boolean
  /** Animation time of the current pose (zones of moving objects follow it). */
  private time = 0
  /**
   * A cartoon's story (keyframe timelines) poses at a cartoon's pace, ~60 a second while the phone keeps up
   * (`PoseRate`); other scenes ~30, as their slow motion needs.
   */
  private readonly storyRate: PoseRate | null
  private storyPosedAt = -Infinity
  /** Difference highlighted by a hint, or -1. */
  private hinted = -1
  /** A miss waits DOUBLE_TAP_MS: if it turns out to be the first tap of a double tap, it is dropped. */
  private pendingMiss: { timer: number; tap: Tap } | null = null

  constructor(container: HTMLElement, level: Level, onTap: (hit: number, tap: Tap) => void, options: BoardOptions = {}) {
    this.level = level
    this.onTap = onTap
    this.zoom = options.zoom ?? true
    const turn: PictureTransform = options.flipped ? 'rotate-180' : 'none'
    this.turn = turn
    this.transforms = [turn, combineTransforms(options.transformB ?? 'none', turn)]
    this.onSecret = options.onSecret
    this.onAnimate = options.onAnimate
    this.pictures = this.transforms.map((t, i) => createPicture(level, i as 0 | 1, t, options.extras))
    this.storyRate = this.pictures.some((p) => p.animated.some((a) => a.animation.type === 'keys')) ? new PoseRate() : null
    this.secretLeft = !!level.secret && !options.secretTaken
    if (level.secret && !this.secretLeft) for (const p of this.pictures) takeSecret(p, level.secret, false)
    const svgs = this.pictures.map((p) => p.svg)
    this.viewport = new Viewport(svgs, level.viewBox.w, level.viewBox.h, (s) => options.onZoom?.(s), this.transforms)
    this.gestures = new Gestures(
      container,
      svgs,
      this.viewport,
      {
        onTap: (svg, x, y) => this.tap(svgs.indexOf(svg) as 0 | 1, x, y),
        onDoubleTap: (svg, x, y) => this.doubleTap(svgs.indexOf(svg) as 0 | 1, x, y),
      },
      this.zoom,
    )
    this.pose(0, performance.now())
    // A stays left of (or above) B in right-to-left languages too.
    container.dir = 'ltr'
    for (const svg of svgs) container.append(svg)
    this.effects = new EffectLayer(container)
  }

  /** Shows picture B another way (the player turns it back to normal and again); marks turn along. */
  setTransformB(transform: PictureTransform): void {
    this.transforms[1] = combineTransforms(transform, this.turn)
    turnPicture(this.pictures[1], this.transforms[1], this.level.viewBox)
    this.viewport.setTransform(1, this.transforms[1])
  }

  /** The pictures have moving objects (a drawn scene's animations); pixel pictures stand still. */
  get animated(): boolean {
    return this.pictures.some((p) => p.animated.length > 0)
  }

  /** How many times the pictures have been posed (the developer's frame meter). */
  get poses(): number {
    return this.pictures[0].poses
  }

  /** A zoom animation is running: `pose` must be called every frame. */
  get zooming(): boolean {
    return this.viewport.animating
  }

  /** A hint is shown and its difference not found yet. */
  get hinting(): boolean {
    return this.hinted >= 0
  }

  /** Poses the pictures at animation time t and advances the zoom animation; called every frame. */
  pose(t: number, now: number): void {
    this.time = t
    if (!this.storyRate) for (const p of this.pictures) animatePicture(p, this.level.differences, t)
    else if (this.storyRate.due(now, this.storyPosedAt)) {
      this.storyPosedAt = now
      for (const p of this.pictures) animatePicture(p, this.level.differences, t, 0)
    }
    this.viewport.step(now)
  }

  /** Circles a found difference on both pictures; also ends its hint. Returns true if it did. */
  markFound(index: number, color?: string): boolean {
    for (const p of this.pictures) addFoundMark(p, index, this.zone(p, index), this.effects, color)
    if (index !== this.hinted) return false
    this.clearHint()
    return true
  }

  markMiss({ picture, x, y }: Omit<Tap, 'time'>): void {
    addMissMark(this.pictures[picture], x, y, this.effects)
  }

  /** Dashed circle larger than the zone, shifted so that the zone is somewhere inside it; shown until found. */
  showHint(index: number): void {
    const r = this.level.differences[index].r
    const angle = Math.random() * 2 * Math.PI
    const shift = r * (HINT_SCALE - 1) * 0.7 * Math.random()
    const dx = Math.cos(angle) * shift
    const dy = Math.sin(angle) * shift
    this.clearHint()
    for (const p of this.pictures) addHintMark(p, index, this.zone(p, index), dx, dy)
    this.hinted = index
  }

  clearHint(): void {
    for (const p of this.pictures) removeHintMarks(p)
    this.hinted = -1
  }

  /** Shows only the given pictures ("memory" mode shows A, then B); hidden pictures take no taps. */
  show(pictures: (0 | 1)[]): void {
    this.pictures.forEach((p, i) => (p.svg.style.display = pictures.includes(i as 0 | 1) ? '' : 'none'))
  }

  /** Outlines the unfound differences in red (found marks drawn later cover them): a development tool, and the answer of a "memory" round. */
  reveal(found: boolean[]): void {
    for (const p of this.pictures) found.forEach((f, i) => f || addRevealMark(p, i, this.zone(p, i)))
  }

  /** Takes the hidden key off both pictures with its shine; later taps there are ordinary. */
  takeSecret(): void {
    if (!this.level.secret || !this.secretLeft) return
    this.secretLeft = false
    for (const p of this.pictures) takeSecret(p, this.level.secret, true)
  }

  resetZoom(): void {
    this.viewport.reset()
    this.onAnimate?.()
  }

  destroy(): void {
    this.gestures.destroy()
    if (this.pendingMiss) clearTimeout(this.pendingMiss.timer)
    for (const p of this.pictures) p.svg.remove()
    this.effects.destroy()
  }

  /** Zone of a picture at the current pose: a moving object may be elsewhere on the other picture. */
  private zone(p: Picture, index: number) {
    return zonesAt(p, this.level.differences, this.time)[index]
  }

  /**
   * Scene point of a client point, or null outside the visible scene (letterbox). The viewBox is in shown
   * coordinates: a mirrored or turned picture's point is turned back.
   */
  private scenePoint(picture: 0 | 1, clientX: number, clientY: number) {
    const svg = this.pictures[picture].svg
    const pt = toViewBox(svg, clientX, clientY)
    const vb = svg.viewBox.baseVal
    if (!pt || pt.x < vb.x || pt.y < vb.y || pt.x > vb.x + vb.width || pt.y > vb.y + vb.height) return null
    return inverseTransformPoint(this.transforms[picture], pt, this.level.viewBox)
  }

  private tap(picture: 0 | 1, clientX: number, clientY: number): void {
    this.commitMiss()
    const pt = this.scenePoint(picture, clientX, clientY)
    if (!pt) return
    const tap: Tap = { picture, x: pt.x, y: pt.y, time: performance.now() }
    const hit = hitTest(tapZonesAt(this.pictures[picture], this.level.differences, this.time), tap.x, tap.y)
    if (hit < 0 && this.onSecretKey(picture, tap)) {
      this.onSecret?.(tap)
      return
    }
    if (hit < 0 && this.zoom) {
      this.pendingMiss = { timer: window.setTimeout(() => this.commitMiss(), DOUBLE_TAP_MS), tap }
      return
    }
    this.onTap(hit, tap)
  }

  /** The tap lands on the hidden key, still shown on this picture. */
  private onSecretKey(picture: 0 | 1, tap: Tap): boolean {
    const secret = this.level.secret
    return !!secret && this.secretLeft && (secret.on === 'both' || picture === 1) && hitTest([secret], tap.x, tap.y) === 0
  }

  private doubleTap(picture: 0 | 1, clientX: number, clientY: number): void {
    if (this.pendingMiss) {
      clearTimeout(this.pendingMiss.timer)
      this.pendingMiss = null
    }
    const pt = this.scenePoint(picture, clientX, clientY)
    if (this.viewport.scale > 1) this.viewport.reset()
    else if (pt) this.viewport.zoomTo(DOUBLE_TAP_SCALE, pt.x, pt.y)
    this.onAnimate?.()
  }

  private commitMiss(): void {
    const miss = this.pendingMiss
    if (!miss) return
    clearTimeout(miss.timer)
    this.pendingMiss = null
    this.onTap(-1, miss.tap)
  }
}
