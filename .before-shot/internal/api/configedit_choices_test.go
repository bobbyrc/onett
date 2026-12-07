package api

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
	agentharness "github.com/bobbyrc/onett/internal/harness"
)

func TestConfigDocumentServesHarnessChoicesPerType(t *testing.T) {
	// The adapters register their choices from init, and this package imports none of them, so
	// the test registers one type itself. "fake" is in config.HarnessTypes.
	prev := agentharness.ChoicesFor("fake")
	t.Cleanup(func() { agentharness.RegisterChoices("fake", prev) })
	agentharness.RegisterChoices("fake", agentharness.Choices{
		Models:  []agentharness.Choice{{Value: "m1", Label: "Model one"}},
		Efforts: []agentharness.Choice{{Value: "high", Label: "High"}},
	})

	x, _, _ := configHarness(t)
	c := x.newUserSession(t, "boss", domain.RoleOwner)
	rec := x.authReq(t, http.MethodGet, "/api/v1/config/document", "", withCookie(c))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())

	var body struct {
		HarnessChoices map[string]agentharness.Choices `json:"harness_choices"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
	require.Contains(t, body.HarnessChoices, "fake")
	assert.Equal(t, "m1", body.HarnessChoices["fake"].Models[0].Value)
	assert.Equal(t, "high", body.HarnessChoices["fake"].Efforts[0].Value)
	// exec registers nothing, so it is left out rather than sent as three empty lists.
	assert.NotContains(t, body.HarnessChoices, "exec")
}
