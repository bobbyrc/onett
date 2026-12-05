package agy

import "github.com/bobbyrc/onett/internal/harness"

// Permission mode values for agy. sandbox is the default onett uses.
const (
	permSandbox    = "sandbox"
	permPlan       = "plan"
	permFullAccess = "full-access"
)

// This is the one place the choices offered to the owner are listed. The model ids are the ones
// `agy models` prints; the effort level is also baked into most of them.
func init() {
	harness.RegisterChoices(harnessType, harness.Choices{
		Models: []harness.Choice{
			{Value: "gemini-4-neon-high", Label: "Gemini 4 Neon (High)"},
			{Value: "gemini-4-carbon-high", Label: "Gemini 4 Carbon (High)"},
			{Value: "gemini-4-hydrogen-high", Label: "Gemini 4 Hydrogen (High)"},
			{Value: "claude-opus-5-5-high", Label: "Claude Opus 5.5 (High)"},
			{Value: "claude-sonnet-5-5-high", Label: "Claude Sonnet 5.5 (High)"},
		},
		Efforts: []harness.Choice{
			{Value: "low", Label: "Low"},
			{Value: "medium", Label: "Medium"},
			{Value: "high", Label: "High"},
			{Value: "xhigh", Label: "Extra high"},
			{Value: "max", Label: "Max"},
		},
		PermissionModes: []harness.Choice{
			{Value: permSandbox, Label: "Sandbox", Hint: "Commands run in a sandbox: workspace and temp dirs writable, no network"},
			{Value: permPlan, Label: "Plan", Hint: "Read-only: shell commands and writes are refused"},
			{Value: permFullAccess, Label: "Full access", Hint: "No sandbox, no permission prompts", Dangerous: true},
		},
	})
}
