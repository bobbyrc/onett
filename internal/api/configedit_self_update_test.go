package api

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestConfigDocumentPatchRequiresResolvedFactorySelfUpdateCommand(t *testing.T) {
	for _, tc := range []struct {
		name       string
		command    string
		wantStatus int
	}{
		{name: "empty reference", command: "", wantStatus: http.StatusUnprocessableEntity},
		{name: "whitespace reference", command: "  \t", wantStatus: http.StatusUnprocessableEntity},
		{name: "configured reference", command: "./update.sh", wantStatus: http.StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("ONETT_TEST_UPDATE_COMMAND", tc.command)
			x := newHarness(t)
			c := x.newUserSession(t, "boss", domain.RoleOwner)
			dir := t.TempDir()
			path := filepath.Join(dir, "onett.yaml")
			text := fmt.Sprintf("server:\n  addr: 127.0.0.1:7777\n  data_dir: %s\nloops:\n  self_update:\n    command: ${ONETT_TEST_UPDATE_COMMAND}\n", dir)
			require.NoError(t, os.WriteFile(path, []byte(text), 0o600))
			cfg, err := config.Parse([]byte(text), path)
			require.NoError(t, err)
			x.ctl.cfg = cfg

			version := config.Version([]byte(text))
			body := fmt.Sprintf(`{"version":%q,"changes":[{"op":"set","path":["loops","self_update","enabled"],"value":true}]}`, version)
			rec := x.authReq(t, http.MethodPatch, "/api/v1/config/document", body, withCookie(c))
			assert.Equal(t, tc.wantStatus, rec.Code, rec.Body.String())
			if tc.wantStatus != http.StatusOK {
				assert.Contains(t, rec.Body.String(), "loops.self_update.command")
				assert.Zero(t, x.ctl.reloadCalls)
				got, readErr := os.ReadFile(path)
				require.NoError(t, readErr)
				assert.Equal(t, text, string(got), "a refused save must not change the file")
				return
			}
			assert.Equal(t, 1, x.ctl.reloadCalls)
			got, readErr := os.ReadFile(path)
			require.NoError(t, readErr)
			assert.Contains(t, string(got), "enabled: true")
		})
	}
}

func TestConfigDocumentPatchKeepsExistingProjectCommandConfigurationEditable(t *testing.T) {
	x := newHarness(t)
	c := x.newUserSession(t, "boss", domain.RoleOwner)
	dir := t.TempDir()
	path := filepath.Join(dir, "onett.yaml")
	text := fmt.Sprintf(`server:
  addr: 127.0.0.1:7777
  data_dir: %s
loops:
  self_update:
    enabled: true
projects:
  app:
    repo: o/app
    loops:
      self_update:
        command: ./update.sh
self_project: app
`, dir)
	require.NoError(t, os.WriteFile(path, []byte(text), 0o600))
	cfg, err := config.Parse([]byte(text), path)
	require.NoError(t, err)
	x.ctl.cfg = cfg

	body := fmt.Sprintf(`{"version":%q,"changes":[{"op":"set","path":["server","addr"],"value":"127.0.0.1:9999"}]}`, config.Version([]byte(text)))
	rec := x.authReq(t, http.MethodPatch, "/api/v1/config/document", body, withCookie(c))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	assert.Equal(t, 1, x.ctl.reloadCalls)
}

func TestConfigFileRepairKeepsExistingProjectCommandConfigurationEditable(t *testing.T) {
	x := newHarness(t)
	c := x.newUserSession(t, "boss", domain.RoleOwner)
	dir := t.TempDir()
	path := filepath.Join(dir, "onett.yaml")
	valid := fmt.Sprintf(`server:
  addr: 127.0.0.1:7777
  data_dir: %s
loops:
  self_update:
    enabled: true
projects:
  app:
    repo: o/app
    loops:
      self_update:
        command: ./update.sh
self_project: app
`, dir)
	invalid := valid + "unknown_key: true\n"
	require.NoError(t, os.WriteFile(path, []byte(invalid), 0o600))
	cfg, err := config.Parse([]byte(valid), path)
	require.NoError(t, err)
	x.ctl.cfg = cfg

	body := fmt.Sprintf(`{"version":%q,"text":%q}`, config.Version([]byte(invalid)), valid)
	rec := x.authReq(t, http.MethodPut, "/api/v1/config/file", body, withCookie(c))
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	got, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Equal(t, valid, string(got))
	assert.Equal(t, 1, x.ctl.reloadCalls)
}
