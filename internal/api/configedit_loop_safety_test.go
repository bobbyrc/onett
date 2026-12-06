package api

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
)

func TestConfigDocumentPatchRefusesFactoryLoopSharedAncestor(t *testing.T) {
	x, path, _ := configHarness(t)
	c := x.newUserSession(t, "boss", domain.RoleOwner)
	text := fmt.Sprintf("server:\n  addr: 127.0.0.1:7777\n  data_dir: %s\nloops: &shared_loops\n  issue_intake:\n    every: 12m\nprojects:\n  example:\n    repo: owner/example\n    loops: *shared_loops\n", filepath.Dir(path))
	require.NoError(t, os.WriteFile(path, []byte(text), 0o600))
	version := config.Version([]byte(text))
	body := fmt.Sprintf(`{"version":%q,"changes":[{"op":"set","path":["loops","issue_intake","every"],"value":"10m"}]}`, version)

	rec := x.authReq(t, http.MethodPatch, "/api/v1/config/document", body, withCookie(c))
	require.Equal(t, http.StatusUnprocessableEntity, rec.Code, rec.Body.String())
	assert.Contains(t, rec.Body.String(), "cannot edit this factory loop independently")
	assert.Contains(t, rec.Body.String(), "edit the shared YAML in Config")
	assert.Zero(t, x.ctl.reloadCalls)
	got, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Equal(t, text, string(got), "a refused save leaves shared YAML untouched")
}
