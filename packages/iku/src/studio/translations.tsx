'use client'
import { CheckIcon, LanguagesIcon, PencilIcon, PlusIcon } from 'lucide-react'
import type { Json } from '../core/content-store.js'
import { isTranslated, type Translations } from '../core/translations.js'
import { useStored, useStudio } from './context.js'
import { Button, Menu } from './ui.js'
import { useApi } from './use-data.js'

/** One language version of a document, with what is needed to find its page. */
export interface Version { id: string; language: string; status: 'draft' | 'published'; document: Json }

export const languageFor = ({ languages, defaultLanguage }: Translations, wanted: unknown): string =>
  languages.find((l) => l.id === wanted)?.id ?? defaultLanguage

/** The language of the lists, kept in this browser. `''` shows all of them. */
export function useListLanguage(): [string, (language: string) => void] {
  const { translations } = useStudio()
  const [stored, store] = useStored<string>('language', translations?.defaultLanguage ?? '')
  return [translations && stored ? languageFor(translations, stored) : '', store]
}

const NONE: Version[] = []
export function useTranslations(id: string, type: string): Version[] {
  const { translations } = useStudio()
  return useApi<{ items: Version[] }>(isTranslated(translations, type) ? `/documents/${encodeURIComponent(id)}/translations` : null).data?.items ?? NONE
}

/** Shows the language of a document, opens its other versions, and starts the ones that are missing. */
export function LanguageMenu({ id, document, versions, saved, disabled, open, create }: { id: string; document: Json; versions: Version[]; saved: boolean; disabled: boolean; open: (document: Json) => void; create: (language: string) => void }) {
  const languages = useStudio().translations!.languages
  const [listed, setListed] = useListLanguage()
  // The lists move along, unless they show every language.
  const follow = (language: string) => { if (listed) setListed(language) }
  return (
    <Menu
      trigger={(p) => <Button {...p} disabled={disabled} aria-label={`Language: ${languages.find((l) => l.id === document.language)?.title ?? document.language}`} icon={LanguagesIcon} className="@max-[25rem]:[&_svg]:hidden"><span className="uppercase">{document.language}</span></Button>}
      items={[
        { heading: 'Language' },
        ...languages.map(({ id: language, title }) => {
          const version = versions.find((v) => v.language === language && v.id !== id)
          if (language === document.language) return { label: title, icon: CheckIcon, selected: true, onSelect: () => {} }
          return version
            ? { label: title, icon: PencilIcon, hint: version.status === 'draft' ? 'Draft' : undefined, onSelect: () => { follow(language); open(version.document) } }
            : { label: title, icon: PlusIcon, hint: 'Create', disabled: !saved, onSelect: () => { follow(language); create(language) } }
        }),
      ]}
    />
  )
}

export const LanguageTag = ({ language }: { language: string }) => <span className="shrink-0 rounded-md bg-pressed px-1 text-xs font-medium uppercase leading-5 text-muted-foreground">{language}</span>
