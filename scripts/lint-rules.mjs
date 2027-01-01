// Two rules for oxlint, which has none of its own for these.

/** No semicolon at the end of a line. One at the start, as in `;(a ?? b)()`, is needed. */
const noSemicolons = {
  create: (context) => ({
    Program() {
      const { tokens } = context.sourceCode.ast
      for (const [i, token] of tokens.entries()) {
        if (token.value !== ';' || token.type !== 'Punctuator' || tokens[i - 1]?.loc.end.line !== token.loc.start.line) continue
        if (tokens[i + 1]?.loc.start.line !== token.loc.start.line) context.report({ loc: token.loc, message: 'Leave out the semicolon' })
      }
    },
  }),
}

/** The config of a site is read everywhere, so a plugin may not bring its server to the browser, or the studio to visitors. */
const pluginParts = {
  create: (context) => ({
    ImportDeclaration(node) {
      const onlyTypes = node.importKind === 'type' || (node.specifiers.length > 0 && node.specifiers.every((s) => s.importKind === 'type'))
      if (!onlyTypes && /^\.\/(server|studio)\b/.test(node.source.value)) context.report({ node, message: 'Load this with `import()`, behind `typeof window`, as the other plugins do' })
    },
  }),
}

export default { meta: { name: 'iku' }, rules: { 'no-semicolons': noSemicolons, 'plugin-parts': pluginParts } }
