# Improvements and opportunities

Written on 29 December 2026. The Sanity format, the import, GROQ, presence, translations, version history, the npm package and `npm create iku` from the first version of this list now exist. Statements about the current state were checked against the code; proposals are marked as such. Sizes are relative: **S** is one contained change, **M** touches several parts, **L** is a project of its own.

## Recommended order

1. **Test on real Turso, R2 and Netlify** (S).
2. **Merging edits per field** (L).

---

## 1. Data types

All Sanity field types work, in the same stored format, except `crossDatasetReference` and `globalDocumentReference`, which point to other Sanity datasets. Remaining differences:

- **Images:** Sanity's crop is kept but cannot be edited, and there is no resizing service.
- **Slugs** cannot contain spaces, `?` or `#`.
- **Arrays** cannot mix plain values with objects. Sanity does not allow this either.
- **`initialValue`** functions cannot be async.

## 2. Moving from Sanity

`iku-cms import:sanity` copies the content; the package README explains the steps. What remains:

| Part | Effort | Notes |
| --- | --- | --- |
| Custom inputs | Medium | Ours receive `onChange(value)`, Sanity's receive patches. Components using `@sanity/ui` or Sanity hooks must be rewritten |
| Third-party plugins | Large | They depend on Sanity's internals and will not run |
| Comments, scheduled releases | Not possible | We have no equivalent yet |
| History | Not possible | Ours starts with the import |

### GROQ

Works, through `groq-js`. Twenty queries on a real dataset gave the same answers as Sanity. If a site outgrows it, simple filters, sorting and slices can be translated to SQL (L).

## 3. Editing together

### What happens now

- **Different documents:** works without limits.
- **Same document:** every save carries the revision it started from. The first save wins. The second person sees "Someone else changed this document" and picks **Load their version** or **Overwrite with mine**. Publishing has the same check, so nobody publishes text they have not seen.
- **Who is here:** open documents show other editors, and take over their changes within a minute.

This prevents *silent* loss, and the version that was not chosen stays in the history. The remaining gaps:

- **It conflicts even on different fields.** One person editing the title and another the SEO text still collide.
- **You choose without a comparison.** The other version has to be restored from the history afterwards.
- Lists only refresh when you return to the browser tab. Live preview updates only reach tabs of the same browser.

### Proposal, in steps that are each useful alone

1. **Merge per field (L).** Send only what changed instead of the whole document. Two people then only conflict on the same field. List items already have stable keys, which this needs.
2. **Typing together in one text field (L).** As in Google Docs. Only worth it if clients ask; step 1 covers most real situations.

## 4. The npm package

- **Other addresses** than `/admin` and `/api/cms` (S).
- **A changelog and automatic releases** (S), and tests against each supported Next.js version.

## 5. Developer experience

| Idea | Why | Size |
| --- | --- | --- |
| **Typed content** | Query results are untyped now. Deriving types from the schema gives autocomplete and catches typos: `fetchContent({ type: 'post' })` returns `Post[]` | M |
| **Field selection** in queries | Queries return whole documents. `select: ['title', 'author.name']` makes pages lighter | S |
| **`iku-cms schema:check`** | Compare stored content with the schema after a change, and list documents that no longer fit | S |
| **Content migrations** | Renaming a field needs no database change, but old content keeps the old name. Offer small scripts with a dry run | M |
| **`iku-cms dev` in one step** | Create the database, first user and example content on first start | S |
| **Image helper** | One component for size, focal point and crop | M |
| **API tokens** | Scripts can only sign in as a person now. Add read or write tokens that can be revoked | M |
| **Webhooks** | Notify other systems after publishing | S |
| **Copying between environments** | Pull production content to a laptop without user accounts | S |

## 6. For editors

| Idea | Size |
| --- | --- |
| Scheduled publishing | M |
| Publishing several documents together | M |
| Undo and redo across the whole form | M |
| Alt text, tags and "where is this used" in the media library | M |
| More roles, such as a writer who cannot publish | M |
| Password reset by email, and signing in with Google or Microsoft | M |

## 7. Before the first client goes live

- Test on real Turso, R2 and Vercel. This has never been done.
- Run the Docker setup again; it was last tested before the new studio and the split into package and demo.
- Schedule backups. `iku-cms export` works, but someone has to run it.
- Add a shared page cache if the site runs on more than one server.
- Measure with a large dataset. Search reads every document, so it will slow down first; SQLite's full-text index is the likely fix.
