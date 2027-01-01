const root = { get current() { return document.querySelector<HTMLElement>('.studio') } }
/** Popups open inside the studio, where its colours and CSS apply, and not at the end of the page. It is looked up when one opens: during a render the previous screen can still be there. */
export const studioRoot = () => root
