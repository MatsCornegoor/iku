# create-iku-cms

Starts a Next.js website with [Iku](https://www.npmjs.com/package/iku-cms) in it: pages, posts, a studio on `/admin` and example content.

```sh
npm create iku-cms@latest my-site
```

It asks for your email address, installs everything, and prints the password of your account. Then run `npm run dev`.

| Option | |
| --- | --- |
| `--name "My site"` | The name of the site. Otherwise made from the folder |
| `--email you@example.com` | Makes your account without asking |
| `--no-example` | Leaves the example content out |
| `--no-install` | Only writes the files |

Needs Node.js 22 or newer. To add Iku to a Next.js site you already have, use `npx iku-cms init`.
