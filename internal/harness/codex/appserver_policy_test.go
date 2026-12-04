package codex

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestAppServerPolicyTable(t *testing.T) {
	yes, no := true, false
	ws := func(net *bool) appPolicy {
		return appPolicy{"workspace-write", sandboxPolicy{Type: "workspaceWrite", NetworkAccess: net}, "on-request"}
	}
	ro := func(net *bool) appPolicy {
		return appPolicy{"read-only", sandboxPolicy{Type: "readOnly", NetworkAccess: net}, "on-request"}
	}
	full := appPolicy{"danger-full-access", sandboxPolicy{Type: "dangerFullAccess"}, "never"}

	for _, tc := range []struct {
		name string
		cfg  harness.Config
		spec harness.Spec
		live liveSettings
		want appPolicy
	}{
		{"default", harness.Config{}, harness.Spec{}, liveSettings{}, ws(&no)},
		{"approve-for-me", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: permApproveForMe}, ws(&no)},
		{"workspace-write", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "workspace-write"}, ws(&no)},
		{"read-only", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "read-only"}, ro(&no)},
		{"danger-full-access", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "danger-full-access"}, full},
		{"bypass", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: permBypass}, full},
		{"full_access config", harness.Config{FullAccess: true}, harness.Spec{}, liveSettings{}, full},
		{"a chosen mode beats full_access", harness.Config{FullAccess: true}, harness.Spec{}, liveSettings{PermissionMode: "read-only"}, ro(&no)},
		{"unknown mode never widens access", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "yolo"}, ws(&no)},
		{"network on workspace-write", harness.Config{}, harness.Spec{}, liveSettings{Network: true}, ws(&yes)},
		{"network on read-only", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "read-only", Network: true}, ro(&yes)},
		{"network is moot in full access", harness.Config{}, harness.Spec{}, liveSettings{PermissionMode: "danger-full-access", Network: true}, full},
		{"profile --sandbox flag", harness.Config{Args: []string{"--sandbox", "read-only"}}, harness.Spec{}, liveSettings{}, ro(&no)},
		{"spec sandbox_mode override", harness.Config{}, harness.Spec{Args: []string{"-c", `sandbox_mode="danger-full-access"`}}, liveSettings{}, full},
		{"profile bypass flag", harness.Config{Args: []string{"--dangerously-bypass-approvals-and-sandbox"}}, harness.Spec{}, liveSettings{}, full},
		{"profile flag beats full_access", harness.Config{FullAccess: true, Args: []string{"-s", "read-only"}}, harness.Spec{}, liveSettings{}, ro(&no)},
		{"unknown flag value ignored", harness.Config{Args: []string{"--sandbox", "nonsense"}}, harness.Spec{}, liveSettings{}, ws(&no)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, policyFor(tc.cfg, tc.spec, tc.live))
		})
	}
}

func TestAppServerSandboxFromArgs(t *testing.T) {
	for _, tc := range []struct {
		args []string
		want string
	}{
		{[]string{"--sandbox", "read-only"}, "read-only"},
		{[]string{"--sandbox=workspace-write"}, "workspace-write"},
		{[]string{"-s", "danger-full-access"}, "danger-full-access"},
		{[]string{"-c", `sandbox_mode="read-only"`}, "read-only"},
		{[]string{"-c=sandbox_mode=read-only"}, "read-only"},
		{[]string{"--config=sandbox_mode='read-only'"}, "read-only"},
		{[]string{"--full-auto"}, "workspace-write"},
		{[]string{"--approve-for-me"}, "workspace-write"},
		{[]string{"--sandbox", "read-only", "--dangerously-bypass-approvals-and-sandbox"}, "danger-full-access"}, // the last wins
		{[]string{"-c", "model=x"}, ""},
		{nil, ""},
	} {
		got, ok := sandboxFromArgs(tc.args)
		assert.Equal(t, tc.want, got, "%v", tc.args)
		assert.Equal(t, tc.want != "", ok)
	}
	// Spec args come after the profile's and win.
	got, _ := sandboxFromArgs([]string{"--sandbox", "read-only"}, []string{"--sandbox", "workspace-write"})
	assert.Equal(t, "workspace-write", got)
}

// buildArgs and the app-server path must agree on which flags choose a sandbox.
func TestAppServerSandboxFlagsMatchHasSandboxFlag(t *testing.T) {
	for _, args := range [][]string{
		{"--sandbox", "read-only"}, {"-s", "read-only"}, {"--approve-for-me"}, {"--full-auto"},
		{"--dangerously-bypass-approvals-and-sandbox"}, {"-c", `sandbox_mode="read-only"`},
		{"-c=sandbox_mode=read-only"}, {"--config=sandbox_mode=read-only"},
	} {
		_, ok := sandboxFromArgs(args)
		assert.True(t, ok, "%v", args)
		assert.True(t, hasSandboxFlag(args), "%v", args)
	}
}

func TestAppServerLiveFromSpec(t *testing.T) {
	l := liveFromSpec(harness.Spec{Model: "m", Effort: "e", PermissionMode: "read-only", AllowedTools: []string{"Read", chatCLIRule}})
	assert.Equal(t, liveSettings{Model: "m", Effort: "e", PermissionMode: "read-only", Network: true}, l)
	// Every other rule is Claude Code syntax and ignored.
	assert.False(t, liveFromSpec(harness.Spec{AllowedTools: []string{"Bash(git:*)"}}).Network)
}

func TestBuildAppServerArgs(t *testing.T) {
	assert.Equal(t, []string{"codex", "app-server"}, buildAppServerArgs(harness.Config{}, harness.Spec{}, nil))
	assert.Equal(t,
		[]string{"/opt/codex", "--x", "app-server", "-a", "-b", "-c", "project_doc_max_bytes=0"},
		buildAppServerArgs(
			harness.Config{Command: []string{"/opt/codex", "--x"}, Args: []string{"-a"}},
			harness.Spec{Args: []string{"-b"}, NoProjectConfig: true}, nil))
	// The sandbox and approval policy are never on the command line.
	args := buildAppServerArgs(harness.Config{FullAccess: true}, harness.Spec{PermissionMode: "read-only", ResumeSessionID: "x", Model: "m", Effort: "high"}, nil)
	assert.Equal(t, []string{"codex", "app-server"}, args)
}
