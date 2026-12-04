# Running the config walk again

`config-walk.spec.ts` drives each config job in the audit against the same in-browser mock as
`npm run shots`, with the real config schema in place of the mock's three-section stub. The walk's route
handlers keep a fresh in-memory document per scene and return saved state when the UI refetches.
Repository checks, config reload and address-restart feedback, role and user mutation, secret
presence, trigger mutation and test delivery responses are fixtures. The only server
is Vite on loopback. Use synthetic values with this script.

The browser mock handles writes and seeds example run history. A local preview helper reads
only the synthetic settings. It uses production config validation, restart checks, loop listing
and policy evaluation. The loop listing reads example history from an in-memory database. It never starts the engine or calls the live API.

1. Build the preview helper and dump the real schema, built-in routing and harness choices.
   From the repository root:

   ```sh
   mkdir -p web/e2e-results
   mise exec -- go build -o web/e2e-results/config-walk-preview ./docs/proposals/config-ease/walk
   web/e2e-results/config-walk-preview > web/e2e/config-walk-schema.json
   ```

2. Copy the spec and its Playwright config into `web/`, build, and run:

   ```sh
   cp docs/proposals/config-ease/walk/config-walk.spec.ts web/e2e/
   cp docs/proposals/config-ease/walk/playwright.walk.config.ts web/
   cd web && npm run build && npx playwright test -c playwright.walk.config.ts --workers=4
   ```

   Shots land in `web/e2e-results/walk/` with a `.txt` beside each giving the page height and its
   headings.

3. Remove the copied spec, Playwright config, generated schema and preview binary afterwards.
