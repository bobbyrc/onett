package codex

import (
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestBuildArgsPassesImagesBeforePromptDash(t *testing.T) {
	spec := harness.Spec{Workdir: "/w", Images: []string{"/a.png", "/b.jpg"}}
	args := buildArgs(harness.Config{}, spec)
	assert.Equal(t, []string{
		"codex", "exec", "--json", "--skip-git-repo-check", "-C", "/w",
		"--approve-for-me", "-i", "/a.png", "-i", "/b.jpg", "-",
	}, args)
}

func TestBuildArgsResumePassesImages(t *testing.T) {
	spec := harness.Spec{ResumeSessionID: "t1", Images: []string{"/a.png"}}
	args := buildArgs(harness.Config{}, spec)
	assert.Equal(t, []string{
		"codex", "exec", "resume", "t1", "--json", "--skip-git-repo-check",
		"-c", `sandbox_mode="workspace-write"`, "-i", "/a.png", "-",
	}, args)
}
