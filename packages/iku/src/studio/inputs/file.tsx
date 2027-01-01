'use client'
import { CropIcon, DownloadIcon, EllipsisVerticalIcon, FileIcon, ImageIcon, RotateCcwIcon, SearchIcon, UploadIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ImageCrop, ImageHotspot } from '../../core/image.js'
import type { InputProps } from '../../core/schema/index.js'
import { formatSize, upload } from '../api.js'
import type { Asset } from '../../core/media-store.js'
import { CroppedImage } from '../cropped-image.js'
import { Fields, useForm } from '../form.js'
import { MediaBrowser } from '../media-browser.js'
import { Button, Dialog, Icon, IconButton, Menu, Notice } from '../ui.js'
import { rememberAsset, useAsset } from '../use-data.js'
import { CropEditor } from './crop.js'

/** Image and file fields: upload, drop, paste, or pick from the library, plus cropping and a focal point for images. */
export function FileInput({ id, type, value, path, readOnly, invalid }: InputProps) {
  const { edit } = useForm()
  const asset = useAsset(value?.asset?._ref)
  const picker = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [dialog, setDialog] = useState<'browse' | 'crop' | null>(null)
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
  const reframe = (crop?: ImageCrop, point?: ImageHotspot) => edit(path, (current: any) => {
    const { hotspot, crop: _crop, ...rest } = current ?? {}
    return { ...rest, ...(crop && { crop }), ...(point && { hotspot: { _type: 'sanity.imageHotspot', width: 1, height: 1, ...hotspot, ...point } }) }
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
              {asset && <CroppedImage contain url={asset.url} alt={value.alt ?? name} crop={value.crop} />}
              <div className="absolute right-2 top-2 flex gap-1">{canCrop && asset && <IconButton mode="ghost" label="Crop and focal point" icon={CropIcon} onClick={() => setDialog('crop')} />}{options}</div>
            </div>
          ) : (
            <div className="flex items-center gap-2 p-2"><Icon icon={FileIcon} className="size-8 text-muted-foreground" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{name}</span><span className="text-muted-foreground">{details}</span></span>{options}</div>
          )}
      </div>
      {error && <Notice>{error}</Notice>}
      {type.fields.length > 0 && value?.asset && <Fields type={type} value={value} path={path} />}
      {dialog === 'browse' && <Dialog wide title={isImage ? 'Select image' : 'Select file'} onClose={() => setDialog(null)}><MediaBrowser kind={isImage ? 'image' : undefined} onPick={(picked) => { rememberAsset(picked); choose(picked); setDialog(null) }} /></Dialog>}
      {dialog === 'crop' && canCrop && asset && <Dialog title="Crop and focal point" onClose={() => setDialog(null)}><CropEditor url={asset.url} size={asset.meta} crop={value.crop} hotspot={value.hotspot} onChange={reframe} /></Dialog>}
    </div>
  )
}
