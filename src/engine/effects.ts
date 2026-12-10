// The short effects of a tap — a find's circle springing open with its glow, wave and sparks, a miss's shaking
// cross — drawn in an HTML layer over the pictures, not in their svg. Inside an svg the browser plays them on the
// main thread and repaints the picture under them every frame, which a mid-range phone shows as a stutter; here each
// part is an element of its own that only moves, scales and fades as a whole, which the compositor plays alone.
// An effect stays where its scene point was on screen as it started (it is over before a zoom would matter) and is
// clipped to its picture, as a mark drawn in the svg is.

type Zone = { x: number; y: number; r: number }

const SPARKS = 10
const SPARK_GOLD = '#facc15'
const MISS_COLOR = '#ef4444'
/** How long the circle of a find springs open; then its mark in the svg takes over. */
const RING_MS = 600

/** How long a find's effect plays (its wave, the last to end: 120 ms late, 700 ms long). */
export const FOUND_MARK_MS = 820

/** Where an effect plays: `point`, a zero-size box at the scene point; `k`, screen px per scene unit there. */
interface Spot {
  clip: HTMLDivElement
  point: HTMLDivElement
  k: number
}

function box(styles: Partial<CSSStyleDeclaration>): HTMLDivElement {
  const div = document.createElement('div')
  Object.assign(div.style, { position: 'absolute', ...styles })
  return div
}

/** A round part of `size` px, centered on the effect's point. */
function round(size: number, styles: Partial<CSSStyleDeclaration>): HTMLDivElement {
  return box({ left: `${-size / 2}px`, top: `${-size / 2}px`, width: `${size}px`, height: `${size}px`, borderRadius: '50%', boxSizing: 'border-box', ...styles })
}

export class EffectLayer {
  private readonly root: HTMLDivElement

  constructor(container: HTMLElement) {
    // A zero-size box at the container's corner: effects are placed from its position, whatever the layout.
    this.root = box({ left: '0', top: '0', width: '0', height: '0', pointerEvents: 'none', zIndex: '1' })
    this.root.setAttribute('aria-hidden', 'true')
    container.append(this.root)
  }

  /**
   * A find on picture `svg`: `space` is the group its marks are drawn in, so the zone (in scene units) lands where
   * the picture shows it, turned, mirrored or zoomed. Resolves when the circle has sprung open (the svg's own mark
   * is shown then); null when the picture is not on screen (nothing played).
   */
  found(svg: SVGSVGElement, space: SVGGraphicsElement, zone: Zone, color: string): Promise<void> | null {
    const spot = this.spot(svg, space, zone.x, zone.y)
    if (!spot) return null
    const r = zone.r * spot.k
    const parts: Animation[] = []
    const play = (el: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      spot.point.append(el)
      parts.push(el.animate(keyframes, { fill: 'backwards', ...options }))
    }
    // Soft glow filling the circle.
    play(
      round(2 * r, { background: `color-mix(in srgb, ${color} 35%, transparent)` }),
      [
        { transform: 'scale(0.3)', opacity: 1 },
        { transform: 'scale(1.05)', opacity: 0 },
      ],
      { duration: 550, easing: 'ease-out', fill: 'both' },
    )
    // A wave running out of the circle.
    play(
      round(2 * r + 6, { border: `3px solid ${color}` }),
      [
        { transform: 'scale(1)', opacity: 0.9 },
        { transform: 'scale(1.75)', opacity: 0 },
      ],
      { duration: 700, delay: 120, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' },
    )
    // Sparks flying off the rim, every other one golden.
    const turn = Math.random() * 2 * Math.PI
    const size = 2 * Math.max(4, zone.r * 0.13) * spot.k
    for (let i = 0; i < SPARKS; i++) {
      const a = turn + (i / SPARKS) * 2 * Math.PI
      const far = r * (i % 2 ? 1.55 : 1.85)
      const [cos, sin] = [Math.cos(a), Math.sin(a)]
      play(
        round(size, { background: i % 2 ? SPARK_GOLD : color }),
        [
          { transform: `translate(${cos * r * 0.7}px, ${sin * r * 0.7}px) scale(0.4)`, opacity: 0 },
          { transform: `translate(${cos * r * 1.05}px, ${sin * r * 1.05}px) scale(1.3)`, opacity: 1, offset: 0.3 },
          { transform: `translate(${cos * far}px, ${sin * far}px) scale(0)`, opacity: 0.6 },
        ],
        { duration: 650, delay: 60 + (i % 3) * 25, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'both' },
      )
    }
    // The circle springs open from the center, its stroke 4 px like the mark's (a thicker one fading out at first).
    play(
      round(2 * r + 12, { border: `8px solid ${color}` }),
      [
        { transform: 'scale(0.2)', opacity: 0 },
        { transform: 'scale(1.1)', opacity: 0.7, offset: 0.4 },
        { transform: 'scale(1)', opacity: 0 },
      ],
      { duration: RING_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' },
    )
    play(
      round(2 * r + 4, { border: `4px solid ${color}` }),
      [
        { transform: 'scale(0.2)', opacity: 0 },
        { transform: 'scale(1.18)', opacity: 1, offset: 0.45 },
        { transform: 'scale(0.94)', offset: 0.7 },
        { transform: 'scale(1)' },
      ],
      { duration: RING_MS, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
    )
    this.dropWhenDone(spot, parts)
    return parts[parts.length - 1].finished.then(
      () => {},
      () => {},
    )
  }

  /** A miss at scene point (x, y) of picture `svg` (see `found`): the cross pops up and shakes "no" while a red flash
   *  and a wave spread from it, then it shrinks away; it keeps its size on screen, whatever the zoom. */
  miss(svg: SVGSVGElement, space: SVGGraphicsElement, x: number, y: number): void {
    const spot = this.spot(svg, space, x, y)
    if (!spot) return
    // Half the cross, in screen px: what 14 units of an 800-wide drawn scene were on a phone.
    const s = 7
    const parts: Animation[] = []
    const play = (el: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
      spot.point.append(el)
      parts.push(el.animate(keyframes, { fill: 'both', ...options }))
    }
    // Red flash behind the cross.
    play(round(2.6 * s, { background: `color-mix(in srgb, ${MISS_COLOR} 30%, transparent)` }), [
      { transform: 'scale(0.3)', opacity: 1 },
      { transform: 'scale(1.1)', opacity: 0 },
    ], { duration: 450, easing: 'ease-out' })
    // A wave running out of it.
    play(round(2.6 * s, { border: `3px solid ${MISS_COLOR}` }), [
      { transform: 'scale(0.5)', opacity: 0.85 },
      { transform: 'scale(1.7)', opacity: 0 },
    ], { duration: 550, delay: 60, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' })
    const cross = round(2 * s + 8, { borderRadius: '0' })
    cross.innerHTML =
      `<svg viewBox="${-s - 4} ${-s - 4} ${2 * s + 8} ${2 * s + 8}" width="100%" height="100%" style="display:block">` +
      `<path d="M${-s} ${-s}L${s} ${s}M${s} ${-s}L${-s} ${s}" stroke="${MISS_COLOR}" stroke-width="4" stroke-linecap="round"/></svg>`
    const d = s * 0.35
    const at = (dx: number, k: number) => `translateX(${dx}px) scale(${k})`
    play(cross, [
      { transform: at(0, 0.2), opacity: 0 },
      { transform: at(0, 1.25), opacity: 1, offset: 0.14 },
      { transform: at(-d, 1), offset: 0.24 },
      { transform: at(d, 1), offset: 0.34 },
      { transform: at(-d * 0.6, 1), offset: 0.44 },
      { transform: at(d * 0.3, 1), offset: 0.54 },
      { transform: at(0, 1), opacity: 1, offset: 0.7 },
      { transform: at(0, 0.6), opacity: 0 },
    ], { duration: 900, easing: 'ease-out' })
    this.dropWhenDone(spot, parts)
  }

  destroy(): void {
    this.root.remove()
  }

  /** A box clipped to picture `svg` with `point` at scene point (x, y) of `space`; null if the picture is not shown. */
  private spot(svg: SVGSVGElement, space: SVGGraphicsElement, x: number, y: number): Spot | null {
    const pic = svg.getBoundingClientRect()
    const ctm = space.getScreenCTM()
    if (!ctm || !pic.width || !pic.height) return null
    const at = new DOMPoint(x, y).matrixTransform(ctm)
    const origin = this.root.getBoundingClientRect()
    const clip = box({
      left: `${pic.left - origin.left}px`,
      top: `${pic.top - origin.top}px`,
      width: `${pic.width}px`,
      height: `${pic.height}px`,
      overflow: 'hidden',
    })
    const point = box({ left: `${at.x - pic.left}px`, top: `${at.y - pic.top}px`, width: '0', height: '0' })
    clip.append(point)
    this.root.append(clip)
    return { clip, point, k: Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c)) }
  }

  private dropWhenDone(spot: Spot, parts: Animation[]): void {
    const drop = () => spot.clip.remove()
    Promise.all(parts.map((a) => a.finished)).then(drop, drop)
  }
}
