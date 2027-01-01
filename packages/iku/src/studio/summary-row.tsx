'use client'
import type { DocumentSummary } from '../server/summaries.js'
import { useStudio } from './context.js'
import { Preview } from './preview.js'
import { LanguageTag } from './translations.js'
import { StatusDots } from './ui.js'

export function SummaryRow({ item, showType, showLanguage, small }: { item: DocumentSummary; showType?: boolean; showLanguage?: boolean; small?: boolean }) {
  const type = useStudio().schema.getDocument(item.type)
  return (
    <>
      <Preview type={type} value={null} title={item.preview.title} subtitle={showType ? type?.title ?? item.type : item.preview.subtitle} imageUrl={item.preview.media?.url} crop={item.preview.media?.crop} hotspot={item.preview.media?.hotspot} small={small} />
      {showLanguage && item.language && <LanguageTag language={item.language} />}
      <StatusDots status={item.status} hasChanges={item.hasChanges} />
    </>
  )
}
