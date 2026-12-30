import { lexer, type Token, type Tokens } from 'marked'
import { Fragment, type ReactNode } from 'react'
import { DocumentLink } from './open-document.js'

/**
 * Shows Markdown from the assistant. It becomes elements and never HTML, and images are left out:
 * loading one from another address could carry content along to it.
 */
export function Markdown({ text }: { text: string }) {
  return <div className="answer">{blocks(lexer(text))}</div>
}

const decode = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]!)
const each = (tokens: Token[] | undefined, render: (token: Token) => ReactNode) => tokens?.map((token, i) => <Fragment key={i}>{render(token)}</Fragment>)

const blocks = (tokens?: Token[]): ReactNode => each(tokens, (token) => {
  switch (token.type) {
    case 'space': case 'def': return null
    case 'hr': return <hr />
    case 'heading': return <h3>{inline(token.tokens)}</h3>
    case 'paragraph': return <p>{inline(token.tokens)}</p>
    case 'blockquote': return <blockquote>{blocks(token.tokens)}</blockquote>
    case 'code': return <pre><code>{token.text}</code></pre>
    case 'list': {
      const List = token.ordered ? 'ol' : 'ul'
      return <List {...(token.ordered && { start: Number(token.start) || 1 })}>{(token as Tokens.List).items.map((item, i) => <li key={i}>{blocks(item.tokens)}</li>)}</List>
    }
    case 'table': {
      const { header, rows } = token as Tokens.Table
      return <div className="overflow-x-auto"><table><thead><tr>{header.map((c, i) => <th key={i}>{inline(c.tokens)}</th>)}</tr></thead><tbody>{rows.map((row, i) => <tr key={i}>{row.map((c, n) => <td key={n}>{inline(c.tokens)}</td>)}</tr>)}</tbody></table></div>
    }
    // The text of a list item.
    case 'text': return 'tokens' in token && token.tokens ? inline(token.tokens) : decode(token.raw)
    default: return token.raw
  }
})

const inline = (tokens?: Token[]): ReactNode => each(tokens, (token) => {
  switch (token.type) {
    case 'strong': return <strong>{inline(token.tokens)}</strong>
    case 'em': return <em>{inline(token.tokens)}</em>
    case 'del': return <del>{inline(token.tokens)}</del>
    case 'codespan': return <code>{decode(token.text)}</code>
    case 'br': return <br />
    case 'link': return <AnswerLink href={token.href}>{inline(token.tokens)}</AnswerLink>
    case 'image': return token.text
    case 'escape': return decode(token.text)
    case 'text': return 'tokens' in token && token.tokens ? inline(token.tokens) : decode(token.text)
    default: return token.raw
  }
})

/** `doc:post/some-id` opens that document here. */
function AnswerLink({ href, children }: { href: string; children: ReactNode }) {
  const [, type, id] = /^doc:([^/]+)\/(.+)$/.exec(href) ?? []
  if (type) return <DocumentLink type={type} id={id}>{children}</DocumentLink>
  return /^(https?:|mailto:|\/(?![/\\]))/i.test(href) ? <a href={href} target="_blank" rel="noreferrer">{children}</a> : children
}
