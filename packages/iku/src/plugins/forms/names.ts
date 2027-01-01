/** Shared by the form on the site and the server. Without imports, as browsers of visitors load it. */

/** A field that people do not see. Programs that fill in everything give themselves away with it. */
export const TRAP = '_website'
/** Milliseconds from opening the page to sending. */
export const SPENT = '_spent'
/** Characters per kind of answer. */
export const MAX_LENGTH: Record<string, number> = { text: 200, name: 200, email: 254, phone: 40, long: 5000 }
