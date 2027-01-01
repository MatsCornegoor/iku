import { ClipboardListIcon } from 'lucide-react'
import { definePlugin } from '../../core/plugins.js'
import type { DocumentDefinition } from '../../core/schema/index.js'
import type { FormTexts } from './server.js'

export const TYPE = 'form'
export type { FormTexts }
export interface FormsOptions {
  /** What visitors read when something is wrong, in another language or in your own words. The function gets the `language` of the form. */
  texts?: Partial<FormTexts> | ((language: string | undefined) => Partial<FormTexts>)
}

const KINDS = [
  { title: 'Short text', value: 'text' }, { title: 'Long text', value: 'long' }, { title: 'Name', value: 'name' }, { title: 'Email address', value: 'email' },
  { title: 'Phone number', value: 'phone' }, { title: 'Choice', value: 'choice' }, { title: 'Checkbox', value: 'checkbox' },
]
const question = (_key: string, label: string, type: string) => ({ _type: 'question', _key, label, type, required: true })

const form: DocumentDefinition = {
  name: TYPE, type: 'document', icon: ClipboardListIcon, description: 'A form for visitors. What they send is not content: editors read it under Messages.',
  fields: [
    { name: 'title', type: 'string', initialValue: 'Contact', description: 'Not shown with the form. Messages and emails have it above them.', validation: (rule) => rule.required().max(100) },
    {
      name: 'questions', type: 'array', initialValue: [question('name', 'Name', 'name'), question('email', 'Email address', 'email'), question('message', 'Message', 'long')],
      validation: (rule) => rule.required().min(1).max(30),
      of: [{
        name: 'question', type: 'object',
        fields: [
          { name: 'label', type: 'string', title: 'Question', validation: (rule) => rule.required().max(200) },
          { name: 'type', type: 'string', title: 'Kind of answer', initialValue: 'text', options: { list: KINDS }, validation: (rule) => rule.required() },
          { name: 'choices', type: 'array', of: [{ type: 'string', validation: (rule) => rule.required().max(200) }], hidden: ({ parent }) => parent?.type !== 'choice', validation: (rule) => rule.required().min(1).max(50).unique() },
          { name: 'help', type: 'string', title: 'Explanation', validation: (rule) => rule.max(300) },
          { name: 'required', type: 'boolean', initialValue: false, description: 'A checkbox then has to be ticked, for example to agree with something.' },
        ],
        preview: { select: { title: 'label', type: 'type', required: 'required' }, prepare: ({ title, type, required }) => ({ title, subtitle: `${KINDS.find((k) => k.value === type)?.title ?? type}${required ? ', required' : ''}` }) },
      }],
    },
    { name: 'button', type: 'string', title: 'Text of the button', initialValue: 'Send', validation: (rule) => rule.required().max(60) },
    { name: 'success', type: 'text', title: 'Message after sending', rows: 2, initialValue: 'Thank you. Your message has been sent.', validation: (rule) => rule.required().max(1000) },
    {
      name: 'recipients', type: 'array', title: 'Email messages to', private: true, of: [{ type: 'email', validation: (rule) => rule.required() }],
      description: 'Visitors never see these addresses. Messages are always under Messages too, where you can see whether they were emailed.', validation: (rule) => rule.max(5).unique(),
    },
    { name: 'keepDays', type: 'number', title: 'Delete messages after', description: 'In days. Empty keeps them until someone deletes them. A change only counts for new messages.', validation: (rule) => rule.integer().min(1).max(3650) },
  ],
  preview: { select: { title: 'title', questions: 'questions' }, prepare: ({ title, questions }) => ({ title, subtitle: questions?.map((q: { label?: string }) => q.label).join(', ') }) },
}

/** Forms that editors make, and a place in the studio for what visitors send. Show one with `CmsForm` from `iku-cms/plugins/forms/site`. */
export const forms = definePlugin((options: FormsOptions | void) => ({
  name: 'forms',
  types: [form],
  server: async () => (typeof window === 'undefined' ? (await import('./server.js')).server(options ?? {}) : {}),
  studio: () => (typeof window === 'undefined' ? {} : import('./studio.js')),
}))
