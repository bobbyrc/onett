package api

import (
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

func TestCreateGoalRecordsCreatorRun(t *testing.T) {
	x := newHarness(t)
	body := `{"project":"onett","title":"t","body":"b"}`
	create := func(opts ...reqOpt) domain.Goal {
		rec := x.authReq(t, http.MethodPost, "/api/v1/goals", body, opts...)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var g domain.Goal
		decode(t, rec, &g)
		return g
	}

	assert.Equal(t, "run-1", create(withToken(testToken), withHeader(RunIDHeader, "run-1")).CreatedByRun,
		"the API token may name its run")
	assert.Empty(t, create(withToken(testToken)).CreatedByRun)

	c := x.newUserSession(t, "owner", domain.RoleOwner)
	assert.Empty(t, create(withCookie(c), withHeader(RunIDHeader, "run-2")).CreatedByRun,
		"a signed-in user's header is ignored")
}
