import { readPsd, writePsdUint8Array, type BlendMode, type Layer as PsdLayer } from 'ag-psd'
import { copyCanvas, makeCanvas, matrixOf, newLayer, NO_ADJUST, pen, pixelsOf, render, drawLayer, type Doc, type Layer } from './engine'

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over', multiply: 'multiply', screen: 'screen', overlay: 'overlay', darken: 'darken', lighten: 'lighten', 'color dodge': 'color-dodge', 'color burn': 'color-burn',
  'hard light': 'hard-light', 'soft light': 'soft-light', difference: 'difference', exclusion: 'exclusion', hue: 'hue', saturation: 'saturation', color: 'color', luminosity: 'luminosity', 'linear dodge': 'lighter'
}
const NAMES = Object.fromEntries(Object.entries(BLEND).map(([psd, web]) => [web, psd])) as Record<string, BlendMode>

/** Opens a Photoshop file. Folders become plain layers and text becomes pixels. */
export function openPsd(data: ArrayBuffer): Doc {
  const psd = readPsd(data, { skipThumbnail: true })
  const layers: Layer[] = []
  const visit = (list: PsdLayer[], shown: boolean, fade: number) => list.forEach((l) => {
    const visible = shown && !l.hidden
    const opacity = fade * (l.opacity ?? 1)
    if (l.children) return visit(l.children, visible, opacity)
    if (!l.canvas?.width) return
    let mask: HTMLCanvasElement | null = null
    if (l.mask?.canvas) {
      mask = makeCanvas(l.canvas.width, l.canvas.height)
      const ctx = pen(mask)
      const level = l.mask.defaultColor ?? 0
      ctx.fillStyle = `rgb(${level} ${level} ${level})`
      ctx.fillRect(0, 0, mask.width, mask.height)
      ctx.drawImage(l.mask.canvas, (l.mask.left ?? 0) - (l.left ?? 0), (l.mask.top ?? 0) - (l.top ?? 0))
      toAlpha(ctx, mask)
    }
    layers.push(newLayer(l.name || 'Layer', copyCanvas(l.canvas), { x: l.left ?? 0, y: l.top ?? 0, opacity, visible, blend: BLEND[l.blendMode ?? 'normal'] ?? 'source-over', clipped: !!l.clipping, mask, maskOn: !l.mask?.disabled }))
  })
  visit(psd.children ?? [], true, 1)
  if (!layers.length && psd.canvas) layers.push(newLayer('Background', copyCanvas(psd.canvas)))
  if (!layers.length) throw new Error('That PSD has no layers Marquee can read.')
  return { width: psd.width, height: psd.height, layers }
}

/** Photoshop masks are gray pictures; Marquee's are transparency. */
function toAlpha(ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void {
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height)
  for (let i = 0; i < image.data.length; i += 4) { image.data[i + 3] = image.data[i]; image.data[i] = image.data[i + 1] = image.data[i + 2] = 255 }
  ctx.putImageData(image, 0, 0)
}

export function savePsd(doc: Doc): Blob {
  const children: PsdLayer[] = doc.layers.filter((l) => !l.adjustment).map((layer) => {
    const m = matrixOf(layer)
    // Untouched layers keep their own size; turned, scaled or colored ones are drawn out first.
    const plain = layer.scale === 1 && layer.rotation === 0 && layer.adjust === NO_ADJUST && !layer.effects.shadow && !layer.effects.glow && !layer.effects.stroke
    let canvas = pixelsOf({ ...layer, mask: null })
    let [left, top] = [Math.round(m.e), Math.round(m.f)]
    if (!plain) {
      canvas = makeCanvas(doc.width, doc.height)
      drawLayer(pen(canvas), { ...layer, opacity: 1, blend: 'source-over' })
      left = top = 0
    }
    let mask: PsdLayer['mask']
    if (plain && layer.mask) {
      const gray = makeCanvas(layer.mask.width, layer.mask.height)
      const ctx = pen(gray)
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, gray.width, gray.height)
      ctx.drawImage(layer.mask, 0, 0)
      mask = { canvas: gray, left, top, defaultColor: 0, disabled: !layer.maskOn }
    }
    return { name: layer.text?.text.split('\n')[0] || layer.name, canvas, left, top, opacity: layer.opacity, hidden: !layer.visible, blendMode: NAMES[layer.blend] ?? 'normal', clipping: layer.clipped, mask }
  })
  return new Blob([writePsdUint8Array({ width: doc.width, height: doc.height, children, canvas: render(doc) }) as Uint8Array<ArrayBuffer>], { type: 'image/vnd.adobe.photoshop' })
}
