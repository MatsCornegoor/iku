/** Reads the width and height from the start of an image, as a browser would show it. Throws when the bytes are something else than `mimeType` says. */
export interface ImageSize { width: number; height: number }

const text = (b: Buffer, from: number, to: number) => b.toString('latin1', from, to)
const turned = ({ width, height }: ImageSize, turn: boolean): ImageSize => (turn ? { width: height, height: width } : { width, height })

/** What a file is, from its first bytes. */
export function sniffImage(b: Buffer): string | undefined {
  if (b.length > 2 && b.readUInt16BE(0) === 0xffd8) return 'image/jpeg'
  if (text(b, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png'
  if (/^GIF8[79]a$/.test(text(b, 0, 6))) return 'image/gif'
  if (text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP') return 'image/webp'
  if (text(b, 4, 8) === 'ftyp') {
    const brands = text(b, 8, Math.min(b.readUInt32BE(0), 128))
    return /avi[fs]/.test(brands) ? 'image/avif' : /hei[cxms]|mif1/.test(brands) ? 'image/heic' : undefined
  }
  if (/^\uFEFF?(?:<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(?:\[[\s\S]*?\])?[^>]*>|\s)*<svg[\s>]/i.test(b.toString('utf8', 0, 65536))) return 'image/svg+xml'
}

const READERS: Record<string, (b: Buffer) => ImageSize | undefined> = { 'image/jpeg': jpeg, 'image/png': png, 'image/gif': gif, 'image/webp': webp, 'image/avif': avif, 'image/svg+xml': svg }

/** Undefined for formats that are not read here, and for an SVG without a size. */
export function imageSize(bytes: Buffer, mimeType: string): ImageSize | undefined {
  const read = READERS[mimeType]
  if (!read) return
  const found = sniffImage(bytes)
  if (found !== mimeType) throw new Error(found ? `This is a file of type ${found}, with the name of another type` : 'This is not an image, or it is damaged')
  let size: ImageSize | undefined
  // Reading past the end means that a part is missing.
  try { size = read(bytes) } catch { throw new Error('This image is damaged') }
  if (mimeType !== 'image/svg+xml' && !(size && size.width > 0 && size.height > 0)) throw new Error('This image is damaged')
  return size
}

function png(b: Buffer) { return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } }
function gif(b: Buffer) { return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) } }

function jpeg(b: Buffer): ImageSize | undefined {
  let turn = false
  for (let at = 2; at < b.length;) {
    if (b[at] !== 0xff) return
    const marker = b[at + 1]
    // Padding, and markers without content.
    if (marker === 0xff) { at++; continue }
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) { at += 2; continue }
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return turned({ width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5) }, turn)
    const length = b.readUInt16BE(at + 2)
    if (marker === 0xe1 && text(b, at + 4, at + 10) === 'Exif\0\0') turn ||= orientation(b.subarray(at + 10, at + 2 + length)) > 4
    at += 2 + length
  }
}

/** Phones store a photo on its side, and say here how to turn it. 5 to 8 swap the width and height. */
function orientation(b: Buffer): number {
  try {
    const little = text(b, 0, 2) === 'II'
    const u16 = (at: number) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at))
    const start = little ? b.readUInt32LE(4) : b.readUInt32BE(4)
    for (let i = 0; i < u16(start); i++) if (u16(start + 2 + i * 12) === 0x0112) return u16(start + 10 + i * 12)
  } catch { /* Without it, the image is shown as it is stored. */ }
  return 1
}

function webp(b: Buffer): ImageSize | undefined {
  const kind = text(b, 12, 16)
  if (kind === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
  if (kind === 'VP8 ') return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff }
  if (kind === 'VP8L') { const bits = b.readUInt32LE(21); return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 } }
}

/** AVIF is a tree of boxes. Parts such as tiles and transparency have a size too, so this looks up the one of the main image. */
function avif(b: Buffer): ImageSize | undefined {
  const boxes = (from: number, to: number) => {
    const found: { type: string; from: number; to: number }[] = []
    for (let at = from; at + 8 <= to;) {
      const short = b.readUInt32BE(at)
      const size = short === 1 ? Number(b.readBigUInt64BE(at + 8)) : short || to - at
      if (size < 8) break
      found.push({ type: text(b, at + 4, at + 8), from: at + (short === 1 ? 16 : 8), to: Math.min(at + size, to) })
      at += size
    }
    return found
  }
  const find = (list: ReturnType<typeof boxes>, type: string) => list.find((x) => x.type === type)
  const meta = find(boxes(0, b.length), 'meta')
  if (!meta) return
  const inside = boxes(meta.from + 4, meta.to)
  const [pitm, iprp] = [find(inside, 'pitm'), find(inside, 'iprp')]
  if (!pitm || !iprp) return
  const main = b[pitm.from] ? b.readUInt32BE(pitm.from + 4) : b.readUInt16BE(pitm.from + 4)
  const parts = boxes(iprp.from, iprp.to)
  const ipco = find(parts, 'ipco')
  if (!ipco) return
  const properties = boxes(ipco.from, ipco.to)
  for (const ipma of parts.filter((x) => x.type === 'ipma')) {
    const [wideId, wideIndex] = [b[ipma.from] > 0, (b[ipma.from + 3] & 1) === 1]
    let at = ipma.from + 8
    for (let n = b.readUInt32BE(ipma.from + 4); n > 0; n--) {
      const id = wideId ? b.readUInt32BE(at) : b.readUInt16BE(at)
      at += wideId ? 4 : 2
      const own: typeof properties = []
      for (let count = b[at++]; count > 0; count--) {
        const index = wideIndex ? b.readUInt16BE(at) & 0x7fff : b[at] & 0x7f
        at += wideIndex ? 2 : 1
        if (properties[index - 1]) own.push(properties[index - 1])
      }
      const ispe = find(own, 'ispe')
      const irot = find(own, 'irot')
      if (id === main && ispe) return turned({ width: b.readUInt32BE(ispe.from + 4), height: b.readUInt32BE(ispe.from + 8) }, !!irot && (b[irot.from] & 1) === 1)
    }
  }
}

const PIXELS: Record<string, number> = { '': 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }

function svg(b: Buffer): ImageSize | undefined {
  const tag = /<svg(?:\s(?:"[^"]*"|'[^']*'|[^>"'])*)?>/i.exec(b.toString('utf8').replace(/<!--[\s\S]*?-->/g, ''))?.[0] ?? ''
  const attribute = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`).exec(tag)?.[1].trim() ?? ''
  const pixels = (value: string) => { const [, n, unit] = /^([\d.]+(?:e[+-]?\d+)?)\s*(px|pt|pc|in|cm|mm)?$/i.exec(value) ?? []; return n ? Number(n) * PIXELS[(unit ?? '').toLowerCase()] : undefined }
  const box = attribute('viewBox').split(/[\s,]+/).map(Number)
  const [boxWidth, boxHeight] = box.length === 4 && box[2] > 0 && box[3] > 0 ? [box[2], box[3]] : []
  const ratio = boxWidth && boxHeight ? boxWidth / boxHeight : undefined
  let [width, height] = [pixels(attribute('width')), pixels(attribute('height'))]
  // One of the two is enough with a viewBox, and without both the viewBox is the size.
  if (!width && !height) [width, height] = [boxWidth, boxHeight]
  else if (ratio) { width ||= height! * ratio; height ||= width / ratio }
  return width && height ? { width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) } : undefined
}
