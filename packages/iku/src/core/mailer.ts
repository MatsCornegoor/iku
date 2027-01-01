import type { Env } from './env.js'
import { AppError } from './errors.js'
import { log } from './log.js'

export interface Mail { to: string | string[]; subject: string; text: string; /** Where an answer goes. */ replyTo?: string }
export type SendMail = (mail: Mail) => Promise<void>

/** Sends through Resend, or null when that is not configured. */
export function createMailer(env: Env): SendMail | null {
  const { RESEND_API_KEY, EMAIL_FROM, RESEND_BASE_URL } = env
  if (!RESEND_API_KEY || !EMAIL_FROM) return null
  return async ({ to, subject, text, replyTo }) => {
    // Neither the address nor the text is logged: the text can hold a sign-in code.
    const failed = (reason: Record<string, unknown>) => {
      log.error('mail.failed', reason)
      return new AppError(502, 'mail_failed', 'The email could not be sent. Try again later, or ask an admin.')
    }
    let response: Response
    try {
      response = await fetch(`${RESEND_BASE_URL}/emails`, {
        method: 'POST', signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${RESEND_API_KEY}`, 'content-type': 'application/json', 'user-agent': 'iku-cms' },
        body: JSON.stringify({ from: EMAIL_FROM, to: [to].flat(), subject, text, ...(replyTo && { reply_to: replyTo }) }),
      })
    } catch (error) { throw failed({ reason: (error as Error).name }) }
    const answer = await response.json().catch(() => null) as { name?: string } | null
    if (!response.ok) throw failed({ status: response.status, reason: answer?.name })
  }
}
