# Core test coverage

The Windows Node 24.16.0 run on 2026-12-17 reported 608 passing and 7 pending tests. For compiled `src/core` files, c8 10.1.3 measured 95.98% lines and statements, 94.82% functions, and 80.70% branches. This excludes the extension host and webview from the coverage denominator. Those layers have separate host and interaction tests.

Run `npm run compile-tests`, then use the following command from the repository root. The coverage tool is installed through npm's execution cache and does not change the project lockfile.

~~~sh
npm exec --yes --package=c8@10.1.3 -- c8 --all --src out/src/core --include 'out/src/core/**/*.js' --reporter=text --reporter=json-summary --reports-dir artifacts/coverage --temp-directory artifacts/coverage/tmp node node_modules/mocha/bin/mocha 'out/test/**/*.test.js' --timeout 30000 --exit
~~~

The coverage run allows a 30-second Mocha timeout for instrumentation. The normal `npm test` run retains its 10-second timeout. Coverage indicates execution, not correctness or full platform support.
