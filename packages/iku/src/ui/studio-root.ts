/** Popups open inside the studio, where its colours and CSS apply, and not at the end of the page. */
export const studioRoot = () => (typeof document === 'undefined' ? undefined : document.querySelector<HTMLElement>('.studio') ?? undefined)
