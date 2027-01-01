'use client'
import { ArrowDownIcon, ArrowUpIcon, BetweenHorizontalEndIcon, BetweenHorizontalStartIcon, EllipsisVerticalIcon, FilePlusIcon, GripVerticalIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { isObject, type Path } from '../../core/paths.js'
import { previewOf } from '../../core/preview.js'
import { type InputProps, isPlain, memberOf, type SchemaType } from '../../core/schema/index.js'
import { Chain, useStudio } from '../context.js'
import { FieldInput, Fields, MarkerIcon, useFocusRequest, useForm, useMarkers } from '../form.js'
import { newItem, withNewKeys } from '../keys.js'
import { Preview } from '../preview.js'
import { Button, Dialog, Icon, IconButton, Menu, type MenuEntry } from '../ui.js'
import { useAsset } from '../use-data.js'

export function ArrayInput({ id, type, value = [], path, readOnly }: InputProps<any[]>) {
  const { edit } = useForm()
  const { formComponents } = useStudio()
  const [open, setOpen] = useState<string | null>(null)
  const [dragged, setDragged] = useState<number | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const plain = isPlain(type.of[0])
  const sortable = !readOnly && type.options.sortable !== false
  const grid = type.options.layout === 'grid' && !plain
  useFocusRequest(path, ([step]) => { if (isObject(step)) setOpen(String(step._key)) })

  const change = (update: (items: any[]) => any[]) => edit(path, (items: any[] | undefined) => {
    const next = update(items ?? [])
    return next.length ? next : undefined
  })
  const move = (from: number, to: number) => change((items) => {
    if (to < 0 || to >= items.length) return items
    const next = [...items]
    next.splice(to, 0, ...next.splice(from, 1))
    return next
  })
  const insert = (member: SchemaType, at?: number) => {
    const item = plain ? (member.kind === 'number' ? 0 : member.kind === 'boolean' ? false : '') : newItem(member)
    change((items) => items.toSpliced(at ?? items.length, 0, item))
    if (!plain) setOpen(item._key)
  }
  const inserts = (label: string, icon: typeof PlusIcon, at: number): MenuEntry[] =>
    type.of.map((m) => ({ label: type.of.length === 1 ? label : `${label}: ${m.title}`, icon, onSelect: () => insert(m, at) }))

  return (
    <div id={id} className="space-y-2">
      {value.length === 0 ? <p className="rounded-md border border-dashed border-line p-3 text-center text-muted-foreground">No items</p> : (
        <ol className={`rounded-md border border-line p-1 ${grid ? 'grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-1' : 'space-y-px'}`}>
          {value.map((item, index) => {
            const key = isObject(item) && item._key ? String(item._key) : String(index)
            const member = memberOf(type, item)
            const itemPath: Path = [...path, isObject(item) && item._key ? { _key: item._key as string } : index]
            const custom = member?.components?.item
            const content: ReactNode = !member ? <p className="p-2 text-danger">Unknown item type “{String(item?._type)}”</p>
              : plain || member.kind === 'reference' ? <div className="py-0.5"><FieldInput type={member} value={item} parent={value} path={itemPath} id={`${id}-${key}`} /></div>
              : <Item member={member} item={item} path={itemPath} open={open === key} onOpen={() => setOpen(key)} onClose={() => setOpen(null)} />
            return (
              <li
                key={key}
                onDragOver={(e) => { if (dragged !== null) { e.preventDefault(); e.stopPropagation(); setOver(index) } }}
                onDrop={(e) => { if (dragged !== null) { e.preventDefault(); e.stopPropagation(); move(dragged, index); setDragged(null); setOver(null) } }}
                className={`rounded-md ${over === index && dragged !== null && dragged !== index ? 'bg-tint' : dragged === index ? 'opacity-50' : ''}`}
              >
                <div className="flex items-center gap-1">
                  {sortable && (
                    <span
                      draggable aria-hidden title="Drag to reorder" className="grid size-5 shrink-0 cursor-grab place-items-center rounded-md text-muted-foreground hover:bg-hover"
                      onDragStart={(e) => { e.stopPropagation(); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); setDragged(index) }}
                      onDragEnd={() => { setDragged(null); setOver(null) }}
                    ><Icon icon={GripVerticalIcon} /></span>
                  )}
                  <div className="min-w-0 flex-1">{member ? <Chain components={[...(custom ? [custom] : []), ...formComponents.item]} props={{ type: member, value: item, path: itemPath, index, children: content }}>{content}</Chain> : content}</div>
                  {(plain || member?.kind === 'reference') && <ItemMarkers path={itemPath} />}
                  {!readOnly && (
                    <Menu
                      trigger={(p) => <IconButton label={`Actions for item ${index + 1}`} icon={EllipsisVerticalIcon} {...p} />}
                      items={[
                        { label: 'Remove', icon: Trash2Icon, danger: true, onSelect: () => change((items) => items.filter((_, i) => i !== index)) },
                        { label: 'Duplicate', icon: FilePlusIcon, onSelect: () => change((items) => items.toSpliced(index + 1, 0, withNewKeys(items[index]))) },
                        ...(sortable ? [
                          { label: 'Move up', icon: ArrowUpIcon, disabled: index === 0, onSelect: () => move(index, index - 1) },
                          { label: 'Move down', icon: ArrowDownIcon, disabled: index === value.length - 1, onSelect: () => move(index, index + 1) },
                          'divider' as const, ...inserts('Add before', BetweenHorizontalStartIcon, index), ...inserts('Add after', BetweenHorizontalEndIcon, index + 1),
                        ] : []),
                      ]}
                    />
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {!readOnly && (type.of.length === 1
        ? <Button large icon={PlusIcon} className="w-full" onClick={() => insert(type.of[0])}>Add item</Button>
        : <Menu side="bottom-start" trigger={(p) => <Button large icon={PlusIcon} className="w-full" {...p}>Add item…</Button>} items={type.of.map((m) => ({ label: m.title, icon: m.icon, onSelect: () => insert(m) }))} />)}
    </div>
  )
}

const ItemMarkers = ({ path }: { path: Path }) => <MarkerIcon markers={useMarkers(path)} />

/** A row with a preview. Its fields open in a dialog over the document. */
function Item({ member, item, path, open, onOpen, onClose }: { member: SchemaType; item: any; path: Path; open: boolean; onOpen: () => void; onClose: () => void }) {
  const markers = useMarkers(path, true)
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={onOpen} className="flex w-full items-center gap-2 rounded-md p-1 text-left hover:bg-hover">
        <ItemPreview member={member} item={item} /><MarkerIcon markers={markers} />
      </button>
      {open && (
        <Dialog title={`Edit ${member.title}`} onClose={onClose}>
          {member.kind === 'object' ? <Fields type={member} value={item} path={path} /> : <FieldInput type={member} value={item} parent={undefined} path={path} id={`i-${item._key}`} />}
        </Dialog>
      )}
    </>
  )
}

export function ItemPreview({ member, item }: { member: SchemaType; item: any }) {
  const preview = previewOf(member, item)
  const asset = useAsset(preview.media?.assetId)
  const fallback = asset?.meta.filename
  return (
    <Preview
      type={member} value={item} title={fallback && preview.title.startsWith('Untitled ') ? fallback : preview.title} subtitle={preview.subtitle ?? member.title}
      imageUrl={asset?.mimeType.startsWith('image/') ? asset.url : undefined} crop={preview.media?.crop} hotspot={preview.media?.hotspot}
    />
  )
}
