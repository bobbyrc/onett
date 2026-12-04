package config

import (
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

var (
	goFieldSelector        = regexp.MustCompile(`\b[A-Za-z][A-Za-z0-9]*\.([A-Z][A-Za-z0-9]*)\b`)
	goFieldWord            = regexp.MustCompile(`\b[A-Z][a-z0-9]+(?:[A-Z][A-Za-z0-9]*)+\b`)
	allowedHelpIdentifiers = []string{"GitHub", "OAuth"}
)

func TestSchemaHelpUsesOwnerFacingLanguage(t *testing.T) {
	var visit func(SchemaNode, string)
	visit = func(node SchemaNode, path string) {
		t.Helper()
		if node.Help != "" {
			lower := strings.ToLower(node.Help)
			require.NotContains(t, lower, "read it with", "%s help exposes an implementation note", path)
			require.NotContains(t, node.Help, "Implementation:", "%s help exposes developer notes", path)
			require.Empty(t, goFieldSelector.FindAllString(node.Help, -1), "%s help uses a Go field selector", path)
			for _, word := range goFieldWord.FindAllString(node.Help, -1) {
				require.True(t, slices.Contains(allowedHelpIdentifiers, word), "%s help uses Go-style identifier %q", path, word)
			}
		}
		for _, field := range node.Fields {
			visit(field, joinPath(path, field.Key))
		}
		if node.Item != nil {
			visit(*node.Item, joinPath(path, "*"))
		}
		for kind, variant := range node.Variants {
			visit(variant, path+"["+kind+"]")
		}
	}
	visit(Schema(), "")
}

func TestSchemaHelpExamplesMatchConfigBehavior(t *testing.T) {
	checks := []struct {
		path     []string
		contains []string
	}{
		{[]string{"limits", "run_shim"}, []string{"pick up the run when it comes back", "Turn this off"}},
		{[]string{"limits", "daily_budget_usd"}, []string{"automatic goal turns and trigger runs", "Work already running can spend past this amount", "Chat with the chief of staff can still start", "its metered cost counts toward the amount", "pauses new automatic work", "Flat-rate subscription runs do not count"}},
		{[]string{"harnesses", "*", "billing"}, []string{"metered", "subscription", "Change this if runs are counted incorrectly"}},
		{[]string{"harnesses", "*", "isolate"}, []string{"Claude Code", "app-server option", "plugins and connectors can still load"}},
		{[]string{"harnesses", "*", "codex", "app_server"}, []string{"one Codex process available across chat turns", "If this Codex version is not supported"}},
		{[]string{"agents", "*", "effort"}, []string{"harness's own terms", "conversation's setting takes precedence"}},
		{[]string{"policies", "*", "max_lines"}, []string{"more added and deleted lines", "at least medium risk"}},
		{[]string{"policies", "*", "rules", "*", "paths"}, []string{"deploy/**", "*.sql"}},
		{[]string{"policies", "*", "ci_grace"}, []string{"risk rules require CI", "Require checks is off", "onett first sees"}},
		{[]string{"policies", "*", "require_checks"}, []string{"30 minutes", "overrides the CI grace period", "do not require CI are unaffected"}},
	}
	for _, check := range checks {
		help := schemaAt(t, check.path...).Help
		for _, phrase := range check.contains {
			require.Contains(t, help, phrase, "%s", strings.Join(check.path, "."))
		}
	}
}
