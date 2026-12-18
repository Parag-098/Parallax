# Dependency licensing and notices

The [production dependency inventory](licenses/production-dependencies.json)
records the npm lockfile's declared licenses, versions, locations and integrity
values. A null integrity value means the lockfile does not provide one.
Regenerate with `node scripts/generate-dependency-inventory.cjs` and verify
with the same command and `--check`. The graph includes direct and transitive
production dependencies. It excludes development-only tools.

## Redistribution

- React and React DOM are bundled in the webview. The generated
  `media/main.js.LICENSE.txt` identifies the bundled code and
  `THIRD_PARTY_REACT_LICENSE.txt` supplies the MIT license text.
- The runtime diff package is BSD-3-Clause. The package's LICENSE is included
  by the extension packaging rules.
- TypeScript is Apache-2.0. Its LICENSE and ThirdPartyNoticeText are included
  with the runtime package.
- The Lezer packages and xmlchars are MIT. Their package LICENSE files are
  included by the packaging rules.
- Saxes is ISC. `THIRD_PARTY_SAXES_LICENSE.txt` contains the notice and
  inherited attribution text.
- Other transitive webview packages are listed in the inventory. Check the
  generated bundle and its notices whenever dependencies change.

These are technical redistribution checks. The repository owner remains
responsible for legal approval and review of the final distribution.
