# Running the config walk again

`config-walk.spec.ts` drives each config job in the audit against the same in-browser mock as
`npm run shots`, with the real config schema in place of the mock's three-section stub. The walk's route
handlers keep a fresh in-memory document per scene and return saved state when the UI refetches.
Repository checks, config reload and address-restart feedback, role and user mutation, secret
presence, loop state, trigger mutation and test delivery responses are fixtures. The only server
is Vite on loopback. Use synthetic values with this script.

The walk is kept
here, not in `web/e2e/`, because it is a design record, not a check CI runs. To run it:

1. Dump the real schema, built-in routing and harness choices from Go into
   `web/e2e/config-walk-schema.json`. From the repository root, save this as
   `internal/zzdump/main.go`, run it, then delete the directory:

   ```go
   package main

   import (
   	"encoding/json"
   	"os"

   	"github.com/bobbyrc/onett/internal/config"
   	agentharness "github.com/bobbyrc/onett/internal/harness"
   	_ "github.com/bobbyrc/onett/internal/harness/agy"
   	_ "github.com/bobbyrc/onett/internal/harness/claude"
   	_ "github.com/bobbyrc/onett/internal/harness/codex"
   )

   func main() {
   	out := map[string]agentharness.Choices{}
   	for _, typ := range config.HarnessTypes {
   		c := agentharness.ChoicesFor(typ)
   		if len(c.Models)+len(c.Efforts)+len(c.PermissionModes) > 0 {
   			out[typ] = c
   		}
   	}
   	_ = json.NewEncoder(os.Stdout).Encode(map[string]any{
   		"schema": config.Schema(), "default_routing": config.DefaultRouting(), "harness_choices": out,
   	})
   }
   ```

   ```sh
   mise exec -- go run ./internal/zzdump > web/e2e/config-walk-schema.json && rm -r internal/zzdump
   ```

2. Copy the spec and its Playwright config into `web/`, build, and run:

   ```sh
   cp docs/proposals/config-ease/walk/config-walk.spec.ts web/e2e/
   cp docs/proposals/config-ease/walk/playwright.walk.config.ts web/
   cd web && npm run build && npx playwright test -c playwright.walk.config.ts --workers=4
   ```

   Shots land in `web/e2e-results/walk/` with a `.txt` beside each giving the page height and its
   headings.

3. Remove the copied spec, Playwright config and generated schema from `web/` afterwards.
