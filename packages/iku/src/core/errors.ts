/** An expected failure with a message that is safe to show to the user. */
export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message)
    this.name = 'AppError'
  }
}
export const notFound = (what = 'Document') => new AppError(404, 'not_found', `${what} not found`)
export const badRequest = (message: string, details?: unknown) => new AppError(400, 'bad_request', message, details)
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, details)
