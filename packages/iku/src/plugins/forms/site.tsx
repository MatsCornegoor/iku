import { editable } from '../../core/editing.js'
import { SiteForm, type SiteFormProps } from './site-form.js'

export type { FormClasses } from './site-form.js'
interface Question { _key: string; label?: string | null; type?: string | null; required?: boolean | null; choices?: string[] | null; help?: string | null }
export interface CmsFormProps extends Omit<SiteFormProps, 'form'> {
  /** A document of type `form`, as `fetchContent` gives it. Without one, nothing is shown. */
  form: { _id: string; questions?: Question[] | null; button?: string | null } | null | undefined
}

/**
 * A form from the content, without any styles. It also works without JavaScript. Use `className` and `classNames`, or
 * the elements themselves, to make it look like the site.
 */
export function CmsForm({ form, ...props }: CmsFormProps) {
  if (!form?._id || !Array.isArray(form.questions)) {
    if (process.env.NODE_ENV !== 'production' && form) console.warn('CmsForm: this is not a whole form. Ask for the document behind the reference: form-> in GROQ, or expand: [\'form\']')
    return null
  }
  // Only what visitors may see goes to the browser, whatever the document holds.
  const questions = form.questions.map((q) => ({ key: q._key, label: q.label ?? '', type: q.type ?? 'text', required: !!q.required, choices: q.choices ?? [], help: q.help, edit: editable(form, 'questions', { _key: q._key }) }))
  return <SiteForm {...props} form={{ id: form._id, button: form.button ?? 'Send', edit: editable(form, 'button'), questions }} />
}
