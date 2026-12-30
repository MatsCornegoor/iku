'use client'
import { CropIcon, DownloadIcon, EllipsisVerticalIcon, FileIcon, ImageIcon, RotateCcwIcon, SearchIcon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { InputProps } from '../../core/schema/index.js'
import { formatSize, upload } from '../api.js'
import type { Asset } from '../../core/media-store.js'
import { Fields, useForm } from '../form.js'
import { MediaBrowser } from '../media-browser.js'
import { Button, Dialog, Icon, IconButton, Menu, Notice } from '../ui.js'
import { rememberAsset, useAsset } from '../use-data.js'

/** Image and file fields: upload, drop, paste, or pick from the library, plus a focal point for images. */
export function FileInput({ id, type, value, path, readOnly, invalid }: InputProps) {
  const { edit } = useForm()
  const asset = useAsset(value?.asset?._ref)
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [dialog, setDialog] = useState<'browse' | 'hotspot' | null>(null)
  const [dropping, setDropping] = useState(false)
  const isImage = type.kind === 'image'
  const accept: string | undefined = type.options.accept ?? (isImage ? 'image/*' : undefined)

  const choose = ({ id: assetId, meta }: Asset) => edit(path, (current: any) => {
    const { hotspot: _old, crop: _oldCrop, ...rest } = current ?? {}
    // A text from the library is a start, when the field has a place for it.
    const alt = !rest.alt && meta.alt && type.fields.some((f) => f.name === 'alt' && f.type.kind === 'string') ? { alt: meta.alt } : {}
    return { _type: type.kind, ...rest, ...alt, asset: { _type: 'reference', _ref: assetId } }
  })
  const send = async (file: File | undefined) => {
    if (!file) return
    if (isImage && !file.type.startsWith('image/')) return setError('Choose an image file')
    setBusy(true)
    setError(undefined)
    try {
      const uploaded = await upload(file)
      rememberAsset(uploaded)
      choose(uploaded)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const remove = () => edit(path, (current: any) => {
    const { asset: _asset, hotspot: _hotspot, crop: _crop, ...rest } = current ?? {}
    // Array items keep their identity; a plain field becomes empty.
    return Object.keys(rest).some((k) => k !== '_type') ? rest : undefined
  })
  const name = asset ? asset.meta.filename ?? asset.key.split('/').pop()! : ''
  const details = asset && `${formatSize(asset.size)}${asset.meta.width ? `, ${asset.meta.width} × ${asset.meta.height}` : ''}`
  const options = !readOnly && asset !== undefined && (
    <Menu
      trigger={(p) => <IconButton mode="ghost" label={`${isImage ? 'Image' : 'File'} options`} icon={EllipsisVerticalIcon} {...p} />}
      header={asset && <><p className="max-w-60 truncate font-medium">{name}</p><p className="text-muted-foreground">{details}</p></>}
      items={[
        { label: 'Upload', icon: UploadIcon, onSelect: () => picker.current?.click() },
        { label: 'Select', icon: SearchIcon, onSelect: () => setDialog('browse') },
        ...(asset ? [{ label: 'Open original', icon: DownloadIcon, onSelect: () => void window.open(asset.url) }] : []),
        'divider', { label: 'Clear field', icon: RotateCcwIcon, danger: true, onSelect: remove },
      ]}
    />
  )
  const canCrop = isImage && type.options.hotspot && !readOnly

  return (
    <div className="space-y-5">
      <div
        tabIndex={-1}
        onDragOver={(e) => { if (!readOnly && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => { if (readOnly || !e.dataTransfer.files.length) return; e.preventDefault(); setDropping(false); void send(e.dataTransfer.files[0]) }}
        onPaste={(e) => { if (readOnly || !e.clipboardData.files.length) return; e.preventDefault(); void send(e.clipboardData.files[0]) }}
        className={`relative rounded-md border outline-none ${dropping ? 'border-brand bg-tint' : invalid ? 'border-danger-line bg-danger-tint' : value?.asset ? 'border-field-line' : 'border-dashed border-field-line'}`}
      >
        <input ref={picker} type="file" hidden accept={accept} onChange={(e) => { void send(e.target.files?.[0]); e.target.value = '' }} />
        {!value?.asset || busy ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-1.5 pl-3">
            <span className="flex min-w-0 flex-1 items-center gap-2 text-muted-foreground"><Icon icon={isImage ? ImageIcon : FileIcon} /><span role={busy ? 'status' : undefined}>{busy ? 'Uploading…' : readOnly ? 'This field is read-only' : `Drag or paste ${isImage ? 'image' : 'file'} here`}</span></span>
            {!readOnly && <span className="flex gap-1"><Button id={id} mode="bleed" icon={UploadIcon} disabled={busy} onClick={() => picker.current?.click()}>Upload</Button><Button mode="bleed" icon={SearchIcon} disabled={busy} onClick={() => setDialog('browse')}>Select</Button></span>}
          </div>
        ) : asset === null ? <div className="flex items-center gap-2 p-2 pl-3 text-danger"><span className="flex-1">This file could not be loaded. It may have been deleted.</span>{options}</div>
          : isImage ? (
            <div className="grid h-[clamp(12rem,30vh,20rem)] place-items-center overflow-hidden rounded-sm bg-hover">
              {asset && <img src={asset.url} alt={value.alt ?? name} className="size-full object-contain" />}
              <div className="absolute right-2 top-2 flex gap-1">{canCrop && asset && <IconButton mode="ghost" label="Edit focal point" icon={CropIcon} onClick={() => setDialog('hotspot')} />}{options}</div>
            </div>
          ) : (
            <div className="flex items-center gap-2 p-2"><Icon icon={FileIcon} className="size-8 text-muted-foreground" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{name}</span><span className="text-muted-foreground">{details}</span></span>{options}</div>
          )}
      </div>
      {error && <Notice>{error}</Notice>}
      {type.fields.length > 0 && value?.asset && <Fields type={type} value={value} path={path} />}
      {dialog === 'browse' && <Dialog wide title={isImage ? 'Select image' : 'Select file'} onClose={() => setDialog(null)}><MediaBrowser kind={isImage ? 'image' : undefined} onPick={(picked) => { rememberAsset(picked); choose(picked); setDialog(null) }} /></Dialog>}
      {dialog === 'hotspot' && asset && <Dialog title="Edit focal point" onClose={() => setDialog(null)}><HotspotImage url={asset.url} hotspot={value.hotspot} onChange={(point) => edit([...path, 'hotspot'], { _type: 'sanity.imageHotspot', width: 1, height: 1, ...value.hotspot, ...point })} /></Dialog>}
    </div>
  )
}

function HotspotImage({ url, hotspot, onChange }: { url: string; hotspot?: { x: number; y: number }; onChange: (hotspot: { x: number; y: number }) => void }) {
  const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000
  const point = hotspot ?? { x: 0.5, y: 0.5 }
  return (
    <>
      <button
        type="button" aria-label="Focal point. Click, or use the arrow keys, to choose what stays visible when the image is cropped"
        className="relative mx-auto block max-w-full cursor-crosshair! overflow-hidden rounded-md"
        onClick={(e) => { if (!e.detail) return; const box = e.currentTarget.getBoundingClientRect(); onChange({ x: round((e.clientX - box.x) / box.width), y: round((e.clientY - box.y) / box.height) }) }}
        onKeyDown={(e) => {
          const step = ({ ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] } as Record<string, number[]>)[e.key]
          if (step) { e.preventDefault(); onChange({ x: round(point.x + step[0]), y: round(point.y + step[1]) }) }
        }}
      >
        <img src={url} alt="" className="max-h-[50dvh] min-w-24 max-w-full" />
        <span aria-hidden className="absolute size-6 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1.5px_rgb(0_0_0/0.6)]" style={{ left: `${point.x * 100}%`, top: `${point.y * 100}%` }} />
      </button>
      <p className="mt-3 text-center text-muted-foreground">Click the part that should stay visible when the image is cropped.</p>
      <div className="mt-4 flex justify-center gap-3">
        {[['3 / 4', '3:4'], ['1 / 1', 'Square'], ['16 / 9', '16:9'], ['21 / 9', 'Panorama']].map(([ratio, label]) => (
          <figure key={label} className="text-center text-muted-foreground"><img src={url} alt="" className="mb-1 h-20 rounded-md object-cover" style={{ aspectRatio: ratio, objectPosition: `${point.x * 100}% ${point.y * 100}%` }} />{label}</figure>
        ))}
      </div>
    </>
  )
}
