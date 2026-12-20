package github

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/scm"
)

func TestGetPRListsChecksWithStatusAndDuration(t *testing.T) {
	f := newFake()
	f.on["pr view"] = `{"number":3,"state":"OPEN","headRefName":"onett/x","headRefOid":"abc","statusCheckRollup":[
		{"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-01-01T00:00:00Z","completedAt":"2026-01-01T00:00:12Z"},
		{"__typename":"CheckRun","name":"test","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-01-01T00:00:00Z","completedAt":"2026-01-01T00:01:00Z"},
		{"__typename":"CheckRun","name":"build","status":"IN_PROGRESS","conclusion":"","startedAt":"2026-01-01T00:00:00Z","completedAt":"0001-01-01T00:00:00Z"},
		{"__typename":"CheckRun","name":"docs","status":"COMPLETED","conclusion":"SKIPPED","startedAt":"2026-01-01T00:00:00Z","completedAt":"2026-01-01T00:00:00Z"},
		{"__typename":"CheckRun","name":"neutral","status":"COMPLETED","conclusion":"NEUTRAL"},
		{"__typename":"StatusContext","context":"ci/ext","state":"PENDING"},
		{"__typename":"StatusContext","context":"ci/err","state":"ERROR"},
		{"__typename":"StatusContext","context":"ci/ok","state":"SUCCESS"}
	]}`
	g := NewWithRunner(repo, f.runner())
	pr, err := g.GetPR(context.Background(), 3)
	require.NoError(t, err)
	assert.Equal(t, []scm.Check{
		{Name: "lint", Status: scm.CheckPassed, Duration: 12 * time.Second},
		{Name: "test", Status: scm.CheckFailed, Duration: 60 * time.Second},
		{Name: "build", Status: scm.CheckRunning},
		{Name: "docs", Status: scm.CheckSkipped},
		{Name: "neutral", Status: scm.CheckPassed},
		{Name: "ci/ext", Status: scm.CheckRunning},
		{Name: "ci/err", Status: scm.CheckFailed},
		{Name: "ci/ok", Status: scm.CheckPassed},
	}, pr.Checks)
}

func TestGetPRWithNoChecksReportsEmptyNotNil(t *testing.T) {
	f := newFake()
	f.on["pr view"] = `{"number":3,"state":"OPEN","headRefName":"onett/x","statusCheckRollup":[]}`
	g := NewWithRunner(repo, f.runner())
	pr, err := g.GetPR(context.Background(), 3)
	require.NoError(t, err)
	require.NotNil(t, pr.Checks)
	assert.Empty(t, pr.Checks)
}

func TestGetPRToleratesOddCheckTimestamps(t *testing.T) {
	f := newFake()
	f.on["pr view"] = `{"number":3,"state":"OPEN","headRefName":"onett/x","headRefOid":"abc","statusCheckRollup":[
		{"__typename":"CheckRun","name":"lint","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"","completedAt":"not a time"}
	]}`
	g := NewWithRunner(repo, f.runner())
	pr, err := g.GetPR(context.Background(), 3)
	require.NoError(t, err, "a timestamp used only for display must not fail the read")
	assert.Equal(t, []scm.Check{{Name: "lint", Status: scm.CheckPassed}}, pr.Checks)
}
