package api

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

// taskChanges holds the answer fakeCtl.TaskChange gives per task id.
var taskChanges = map[string]domain.TaskChange{}

func (f *fakeCtl) TaskChange(_ context.Context, id string) (domain.TaskChange, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if err := f.errs["TaskChange"]; err != nil {
		return domain.TaskChange{}, err
	}
	if id == "missing" {
		return domain.TaskChange{}, store.ErrNotFound
	}
	return taskChanges[id], nil
}

// seedTaskChange sets the canned answer for one task id and removes it when the test ends.
func seedTaskChange(t *testing.T, id string, tc domain.TaskChange) string {
	t.Helper()
	taskChanges[id] = tc
	t.Cleanup(func() { delete(taskChanges, id) })
	return "/api/v1/tasks/" + id + "/change"
}

func TestTaskChangeReturnsFilesAndChecks(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-happy", domain.TaskChange{
		HeadSHA: "9f2c1ab",
		Files:   []domain.TaskChangeFile{{Path: "scripts/backup.sh", Additions: 14, Deletions: 5}},
		Checks:  []domain.TaskCheck{{Name: "lint", Status: "passed", DurationMS: 12000}},
	})

	rec := x.call(t, http.MethodGet, path, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"head_sha":"9f2c1ab","files":[{"path":"scripts/backup.sh","additions":14,"deletions":5}],"files_truncated":false,"checks":[{"name":"lint","status":"passed","duration_ms":12000}]}`, rec.Body.String())
}

func TestTaskChangeWithNoPROmitsUnknownFields(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-nopr", domain.TaskChange{})

	rec := x.call(t, http.MethodGet, path, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"files_truncated":false}`, rec.Body.String())
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &m))
	assert.NotContains(t, m, "files", "unknown files must be omitted, not []")
	assert.NotContains(t, m, "checks", "unknown checks must be omitted, not []")
	assert.NotContains(t, m, "head_sha", "unknown head_sha must be omitted")
}

func TestTaskChangeKnownEmptyIsAnEmptyArray(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-empty", domain.TaskChange{
		HeadSHA: "abc",
		Files:   []domain.TaskChangeFile{},
		Checks:  []domain.TaskCheck{},
	})

	rec := x.call(t, http.MethodGet, path, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.JSONEq(t, `{"head_sha":"abc","files":[],"files_truncated":false,"checks":[]}`, rec.Body.String())
}

func TestTaskChangeOmitsWhatTheSCMCouldNotGive(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-partial", domain.TaskChange{
		HeadSHA: "abc",
		Files:   []domain.TaskChangeFile{{Path: "a.go", Additions: 1}},
	})

	rec := x.call(t, http.MethodGet, path, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var m map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &m))
	assert.Contains(t, m, "files")
	assert.NotContains(t, m, "checks", "checks the code host did not give must be omitted, not []")
}

func TestTaskChangeReportsTruncation(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-trunc", domain.TaskChange{
		FilesTruncated: true,
		Files: []domain.TaskChangeFile{
			{Path: "a.go", Additions: 1},
			{Path: "b.go", Additions: 2},
		},
	})

	rec := x.call(t, http.MethodGet, path, "")
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var got domain.TaskChange
	decode(t, rec, &got)
	assert.True(t, got.FilesTruncated)
	assert.Len(t, got.Files, 2)
	assert.Contains(t, rec.Body.String(), `"files_truncated":true`)
}

func TestTaskChangeUnknownTaskIs404(t *testing.T) {
	x := newHarness(t)

	rec := x.call(t, http.MethodGet, "/api/v1/tasks/missing/change", "")
	assert.Equal(t, http.StatusNotFound, rec.Code, rec.Body.String())
}

// A code-host failure is not this case: the engine answers 200 with the field left out (see the
// engine's TestTaskChangeDropsChecksWhenThePRCannotBeRead).
func TestTaskChangeControllerErrorIs500(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-scmerr", domain.TaskChange{})
	x.ctl.errs["TaskChange"] = assert.AnError

	rec := x.call(t, http.MethodGet, path, "")
	assert.Equal(t, http.StatusInternalServerError, rec.Code, rec.Body.String())
}

func TestTaskChangeReadableByOwnerAndAgentTokens(t *testing.T) {
	x := newHarness(t)
	path := seedTaskChange(t, "tc-tokens", domain.TaskChange{HeadSHA: "abc"})

	rec := x.call(t, http.MethodGet, path, "")
	assert.Equal(t, http.StatusOK, rec.Code, "owner token: %s", rec.Body.String())

	rec = x.authReq(t, http.MethodGet, path, "", withToken(auth.AgentToken(testToken)))
	assert.Equal(t, http.StatusOK, rec.Code, "agent token: %s", rec.Body.String())

	rec = x.authReq(t, http.MethodGet, path, "")
	assert.Equal(t, http.StatusUnauthorized, rec.Code, "no credentials: %s", rec.Body.String())
}

func TestTaskChangeIsGetOnly(t *testing.T) {
	x := newHarness(t)

	rec := x.call(t, http.MethodPost, "/api/v1/tasks/t1/change", "")
	assert.Equal(t, http.StatusMethodNotAllowed, rec.Code, rec.Body.String())
}
