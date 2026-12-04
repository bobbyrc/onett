package codex

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// schemaTestEnv turns on the schema tests below. They run the installed `codex`, so they are
// skipped by default and in CI (tests never touch real machine state). After a Codex upgrade run
//
//	ONETT_CODEX_SCHEMA_TEST=1 go test -run 'AppServerSchema' ./internal/harness/codex/
//
// A failure names the schema files whose hash changed and the contract entries that no longer
// hold. Fix the client if the contract broke; then refresh testdata/appserver/schema.lock.json
// (its codexVersion and the hashes of the changed files) and add the version prefix to
// supportedAppServer in appserver_version.go.
const schemaTestEnv = "ONETT_CODEX_SCHEMA_TEST"

type schemaLock struct {
	CodexVersion string            `json:"codexVersion"`
	Files        map[string]string `json:"files"`
}

type contractEntry struct {
	Required []string `json:"required"`
	Uses     []string `json:"uses"`
}

type schemaContract struct {
	Comment              string                   `json:"comment"`
	Messages             map[string]contractEntry `json:"messages"`
	ServerRequestMethods []string                 `json:"serverRequestMethods"`
	Enums                map[string][]string      `json:"enums"`
	ThreadItemTypes      []string                 `json:"threadItemTypes"`
	// TurnInputTypes maps each UserInput type onett sends to the properties it sets on it.
	TurnInputTypes map[string][]string `json:"turnInputTypes"`
}

func loadTestdataJSON(t *testing.T, name string, v any) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join("testdata", "appserver", name))
	require.NoError(t, err)
	d := json.NewDecoder(strings.NewReader(string(b)))
	d.DisallowUnknownFields()
	require.NoError(t, d.Decode(v), name)
}

// generateSchema runs `codex app-server generate-json-schema` into a temp dir and returns it.
func generateSchema(t *testing.T) string {
	t.Helper()
	if os.Getenv(schemaTestEnv) == "" {
		t.Skipf("set %s=1 to regenerate the app-server schema from the installed codex", schemaTestEnv)
	}
	bin, err := exec.LookPath("codex")
	if err != nil {
		t.Skip("codex is not on PATH")
	}
	dir := t.TempDir()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	out, err := exec.CommandContext(ctx, bin, "app-server", "generate-json-schema", "--out", dir).CombinedOutput()
	require.NoError(t, err, string(out))
	return dir
}

func readSchema(t *testing.T, dir, file string) map[string]any {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(file)))
	require.NoError(t, err, file)
	var m map[string]any
	require.NoError(t, json.Unmarshal(b, &m), file)
	return m
}

// node finds "file" or "file#Definition" in the generated tree.
func node(t *testing.T, dir, key string) map[string]any {
	t.Helper()
	file, def, isDef := strings.Cut(key, "#")
	m := readSchema(t, dir, file)
	if !isDef {
		return m
	}
	defs, _ := m["definitions"].(map[string]any)
	d, ok := defs[def].(map[string]any)
	require.True(t, ok, "%s: definition %s is gone", file, def)
	return d
}

func strList(v any) []string {
	l, _ := v.([]any)
	out := make([]string, 0, len(l))
	for _, x := range l {
		if s, ok := x.(string); ok {
			out = append(out, s)
		}
	}
	return out
}

// oneOfValues collects the literal values of an enum-like schema: plain string enums and the
// single property name of an object variant (how `{"applyNetworkPolicyAmendment": …}` is encoded).
func oneOfValues(n map[string]any) []string {
	out := strList(n["enum"])
	variants, _ := n["oneOf"].([]any)
	for _, v := range variants {
		vm, _ := v.(map[string]any)
		out = append(out, strList(vm["enum"])...)
		if vm["type"] == "object" && len(strList(vm["required"])) == 1 {
			out = append(out, strList(vm["required"])...)
		}
	}
	return out
}

func TestAppServerSchemaMatchesLock(t *testing.T) {
	dir := generateSchema(t)
	var lock schemaLock
	loadTestdataJSON(t, "schema.lock.json", &lock)

	var changed []string
	for file, want := range lock.Files {
		b, err := os.ReadFile(filepath.Join(dir, filepath.FromSlash(file)))
		if err != nil {
			changed = append(changed, file+" (missing)")
			continue
		}
		sum := sha256.Sum256(b)
		if hex.EncodeToString(sum[:]) != want {
			changed = append(changed, file)
		}
	}
	slices.Sort(changed)
	require.Empty(t, changed, "schema files changed since the lock was cut at %s: verify the contract test, then refresh the lock", lock.CodexVersion)
}

func TestAppServerSchemaSatisfiesContract(t *testing.T) {
	dir := generateSchema(t)
	var c schemaContract
	loadTestdataJSON(t, "contract.json", &c)

	var broken []string
	for key, want := range c.Messages {
		n := node(t, dir, key)
		props, _ := n["properties"].(map[string]any)
		required := strList(n["required"])
		for _, p := range want.Required {
			if !slices.Contains(required, p) {
				broken = append(broken, key+": "+p+" is no longer required")
			}
		}
		for _, p := range want.Uses {
			if _, ok := props[p]; !ok {
				broken = append(broken, key+": property "+p+" is gone")
			}
		}
	}

	var methods []string
	variants, _ := readSchema(t, dir, "ServerRequest.json")["oneOf"].([]any)
	for _, v := range variants {
		vm, _ := v.(map[string]any)
		props, _ := vm["properties"].(map[string]any)
		method, _ := props["method"].(map[string]any)
		methods = append(methods, strList(method["enum"])...)
	}
	for _, m := range c.ServerRequestMethods {
		if !slices.Contains(methods, m) {
			broken = append(broken, "ServerRequest: method "+m+" is gone")
		}
	}
	for _, m := range methods {
		if !slices.Contains(c.ServerRequestMethods, m) {
			broken = append(broken, "ServerRequest: new method "+m+" must be declined or handled, then listed in contract.json")
		}
	}

	for key, want := range c.Enums {
		got := oneOfValues(node(t, dir, key))
		for _, v := range want {
			if !slices.Contains(got, v) {
				broken = append(broken, key+": value "+v+" is gone")
			}
		}
		for _, v := range got {
			if !slices.Contains(want, v) {
				broken = append(broken, key+": new value "+v+" is not in contract.json")
			}
		}
	}

	inputs := map[string]map[string]any{}
	uv, _ := node(t, dir, "v2/TurnStartParams.json#UserInput")["oneOf"].([]any)
	for _, v := range uv {
		vm, _ := v.(map[string]any)
		props, _ := vm["properties"].(map[string]any)
		typ, _ := props["type"].(map[string]any)
		for _, name := range strList(typ["enum"]) {
			inputs[name] = props
		}
	}
	for typ, want := range c.TurnInputTypes {
		props, ok := inputs[typ]
		if !ok {
			broken = append(broken, "UserInput: type "+typ+" is gone")
			continue
		}
		for _, p := range want {
			if _, ok := props[p]; !ok {
				broken = append(broken, "UserInput "+typ+": property "+p+" is gone")
			}
		}
	}

	var items []string
	item := node(t, dir, "v2/TurnCompletedNotification.json#ThreadItem")
	iv, _ := item["oneOf"].([]any)
	for _, v := range iv {
		vm, _ := v.(map[string]any)
		props, _ := vm["properties"].(map[string]any)
		typ, _ := props["type"].(map[string]any)
		items = append(items, strList(typ["enum"])...)
	}
	for _, it := range c.ThreadItemTypes {
		if !slices.Contains(items, it) {
			broken = append(broken, "ThreadItem: type "+it+" is gone")
		}
	}

	slices.Sort(broken)
	require.Empty(t, broken, "the generated schema no longer satisfies testdata/appserver/contract.json")
}

// TestAppServerContractFilesAreWellFormed runs always: the lock and the contract parse, every
// contract message lives in a locked file, and the lock names the supported Codex release.
func TestAppServerContractFilesAreWellFormed(t *testing.T) {
	var lock schemaLock
	var c schemaContract
	loadTestdataJSON(t, "schema.lock.json", &lock)
	loadTestdataJSON(t, "contract.json", &c)

	require.NotEmpty(t, lock.Files)
	for file, sum := range lock.Files {
		require.Len(t, sum, 64, file)
	}
	for key := range c.Messages {
		file, _, _ := strings.Cut(key, "#")
		require.Contains(t, lock.Files, file, "contract entry %s is not in the lock", key)
	}
	for key := range c.Enums {
		file, _, _ := strings.Cut(key, "#")
		require.Contains(t, lock.Files, file, "enum %s is not in the lock", key)
	}
	require.Contains(t, lock.Files, "ServerRequest.json")
	require.True(t, appServerSupported(lock.CodexVersion), "lock cut at %q, which is not on the allow-list", lock.CodexVersion)
}
