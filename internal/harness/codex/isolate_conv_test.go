package codex

import (
	"slices"
	"testing"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestBuildArgsIsolateIgnoresUserConfig(t *testing.T) {
	for name, spec := range map[string]harness.Spec{
		"new":    {Prompt: "hi"},
		"resume": {Prompt: "hi", ResumeSessionID: "s1"},
	} {
		t.Run(name, func(t *testing.T) {
			if !slices.Contains(buildArgs(harness.Config{Isolate: true}, spec), "--ignore-user-config") {
				t.Error("isolated harness lacks --ignore-user-config")
			}
			if slices.Contains(buildArgs(harness.Config{}, spec), "--ignore-user-config") {
				t.Error("--ignore-user-config without Isolate")
			}
		})
	}
}

func TestBuildArgsChatRuleEnablesNetwork(t *testing.T) {
	for name, resume := range map[string]string{"new": "", "resume": "s1"} {
		t.Run(name, func(t *testing.T) {
			spec := harness.Spec{Prompt: "hi", ResumeSessionID: resume, AllowedTools: []string{"Bash(onett:*)"}}
			args := buildArgs(harness.Config{}, spec)
			i := slices.Index(args, networkAccessOverride)
			if i < 1 || args[i-1] != "-c" {
				t.Errorf("no -c %s in %v", networkAccessOverride, args)
			}
			other := harness.Spec{Prompt: "hi", ResumeSessionID: resume, AllowedTools: []string{"Bash(git:*)", "Read"}}
			if slices.Contains(buildArgs(harness.Config{}, other), networkAccessOverride) {
				t.Error("network enabled by an unrelated rule")
			}
		})
	}
}

// A project's .codex/ directory is read by Codex, not onett, so NoProjectConfig can only drop
// the AGENTS.md budget; pin that it adds nothing else (in particular no trust or config flag).
func TestBuildArgsNoProjectConfigAddsOnlyDocOverride(t *testing.T) {
	base := buildArgs(harness.Config{}, harness.Spec{Prompt: "hi"})
	got := buildArgs(harness.Config{}, harness.Spec{Prompt: "hi", NoProjectConfig: true})
	want := slices.Insert(slices.Clone(base), slices.Index(base, "--approve-for-me"), "-c", noProjectDocOverride)
	if !slices.Equal(got, want) {
		t.Errorf("args = %v, want %v", got, want)
	}
}
