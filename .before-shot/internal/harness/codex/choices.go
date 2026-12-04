package codex

import "github.com/bobbyrc/onett/internal/harness"

// Permission mode values for codex. The first is the default onett uses; the sandbox names are
// codex's own --sandbox values.
const (
	permApproveForMe = "approve-for-me"
	permBypass       = "dangerously-bypass-approvals-and-sandbox"
)

// This is the one place the choices offered to the owner are listed. Codex has no model aliases,
// so Models is the CLI's own catalogue, copied statically: the models named in the agents config
// are added by the engine on top.
//
// Taken from codex-cli 0.172.0 (hidden entries left out, so no gpt-reserve or
// codex-auto-review). To refresh after a CLI upgrade, run `codex app-server`, send
// `{"id":1,"method":"initialize","params":{"clientInfo":{"name":"probe","version":"0"}}}`, then
// `{"method":"initialized"}`, then `{"id":2,"method":"model/list","params":{}}`, and copy each
// returned `model` and `displayName` here.
func init() {
	harness.RegisterChoices(harnessType, harness.Choices{
		Models: []harness.Choice{
			{Value: "gpt-6.2-sol", Label: "GPT-6.2-Sol", Hint: "Fast, go-to model for coding and everyday work"},
			{Value: "gpt-6.2-astra", Label: "GPT-6.2-Astra", Hint: "Most capable, for complex coding and professional work"},
			{Value: "gpt-6.1-terra", Label: "GPT-6.1 Terra", Hint: "Efficient; visual understanding and computer use"},
			{Value: "gpt-6.1-sol", Label: "GPT-6.1-Sol", Hint: "Previous generation, coding and everyday work"},
			{Value: "gpt-6-astra", Label: "GPT-6-Astra", Hint: "Previous generation, complex coding"},
			{Value: "gpt-6-sol", Label: "GPT-6-Sol", Hint: "Legacy, coding and everyday work"},
			{Value: "gpt-6-luna", Label: "GPT-6-Luna", Hint: "Fast and affordable, easier tasks"},
			{Value: "gpt-5.6-sol", Label: "GPT-5.6-Sol", Hint: "Legacy, coding and everyday work"},
			{Value: "gpt-5.6-terra", Label: "GPT-5.6-Terra", Hint: "Legacy balanced model for agentic coding"},
			{Value: "gpt-5.6-luna", Label: "GPT-5.6-Luna", Hint: "Legacy fast model for simpler tasks"},
			{Value: "gpt-daybreak-blue-latest", Label: "Daybreak Blue", Hint: "Agentic coding for defensive cybersecurity work"},
		},
		Efforts: []harness.Choice{
			{Value: "minimal", Label: "Minimal"},
			{Value: "low", Label: "Low"},
			{Value: "medium", Label: "Medium"},
			{Value: "high", Label: "High"},
			{Value: "xhigh", Label: "Extra high"},
		},
		PermissionModes: []harness.Choice{
			{Value: permApproveForMe, Label: "Approve for me", Hint: "Workspace-write sandbox; approvals reviewed automatically"},
			{Value: "read-only", Label: "Read-only", Hint: "The agent can read but not change files"},
			{Value: "workspace-write", Label: "Workspace write", Hint: "The agent can write inside the workspace"},
			{Value: "danger-full-access", Label: "Full access", Hint: "No sandbox", Dangerous: true},
			{Value: permBypass, Label: "Bypass approvals and sandbox", Hint: "Skips every safety check", Dangerous: true},
		},
	})
}
