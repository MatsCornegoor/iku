# create-iku-cms

Starts a Next.js website with [Iku](https://www.npmjs.com/package/iku-cms) in it: a studio on `/admin`, and example content to change.

```sh
npm create iku-cms@latest my-site
```

It asks which template you want and your email address, installs everything, and prints the password of your account. Then run `npm run dev`.

| Template | |
| --- | --- |
| `blank` | A small website to build on: pages made of sections, navigation, light and dark mode. Its first content is in a folder with files |
| `store` | An example shop, with products, a cart without checkout, a journal and two languages |

Each site comes with an `AGENTS.md`, so an agent such as Claude Code or Codex knows how to work on it: open the folder and say what you want to make.

Without a terminal, as for AI agents and in CI, nothing is asked. You then get `blank`, unless you choose:

```sh
npm create iku-cms@latest my-shop -- --template store --email you@example.com
```

| Option | |
| --- | --- |
| `--template blank` | Or `store` |
| `--name "My site"` | The name of the site. Otherwise made from the folder |
| `--email you@example.com` | Makes your account without asking |
| `--no-example` | Starts with an empty database. The files stay, so `npm run seed` can add the example content later |
| `--no-install` | Only writes the files |

Needs Node.js 22 or newer. To add Iku to a Next.js site you already have, use `npx iku-cms init`.
