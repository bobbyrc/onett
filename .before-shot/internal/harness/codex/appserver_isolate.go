package codex

import (
	"bufio"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	"github.com/bobbyrc/onett/internal/harness"
)

// `codex app-server` has no --ignore-user-config, so an isolated harness (cfg.Isolate) is built
// from a denylist instead: the owner's hooks are switched off with `--disable hooks` and every
// MCP server named in $CODEX_HOME/config.toml with `-c mcp_servers.<name>.enabled=false`, both on
// the command line (probed on codex-cli 0.172.0: hooks/list is empty and the server's tools are
// gone, for a resumed thread too, since it is a property of the process) and again in
// thread/start's `config`. Anything the denylist cannot name (servers a plugin brings, the
// codex_apps connectors, a project's own .codex/config.toml) still loads; design, "Isolate".
// When the server names cannot be read with certainty the turn runs on codex exec instead.

// isolation is the denylist for one process; nil means the harness is not isolated.
type isolation struct {
	servers []string // MCP server names from the owner's config.toml, sorted
}

// serverNameRe is what a name may look like to go into a dotted `-c` key unquoted.
var serverNameRe = regexp.MustCompile(`^[A-Za-z0-9_-]+$`)

// isolationFor is the denylist spec's process needs, or nil when cfg is not isolated. An error
// means the owner's MCP servers could not be listed, so isolation cannot be promised.
func (r *runner) isolationFor(spec harness.Spec) (*isolation, error) {
	if !r.cfg.Isolate {
		return nil, nil
	}
	home := r.codexHome(mergeEnv(r.cfg.Env, spec.Env))
	if home == "" {
		h, err := os.UserHomeDir()
		if err != nil {
			return nil, fmt.Errorf("cannot find the codex home: %w", err)
		}
		home = filepath.Join(h, ".codex")
	}
	names, err := mcpServerNames(filepath.Join(home, "config.toml"))
	if err != nil {
		return nil, err
	}
	return &isolation{servers: names}, nil
}

// mcpServerNames lists the [mcp_servers.<name>] tables of a Codex config file. A missing file
// has none. The file is scanned, not parsed (no TOML library is vendored), so anything that could
// hide a server from the scan, an inline or dotted `mcp_servers` key or a name that does not fit
// a dotted key, is an error rather than a guess.
func mcpServerNames(path string) ([]string, error) {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("cannot read %s: %w", path, err)
	}
	defer f.Close()
	seen := map[string]struct{}{}
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		// Table headers may carry spaces after the bracket and quote the key, so compare the
		// header without its brackets and spaces; a quoted `"mcp_servers"` is not listable.
		inner := strings.TrimSpace(strings.TrimLeft(line, "["))
		isTable := strings.HasPrefix(line, "[") && !strings.HasPrefix(line, "[[")
		if rest, ok := strings.CutPrefix(inner, "mcp_servers"); ok && isTable {
			rest = strings.TrimSpace(rest)
			rest, ok = strings.CutPrefix(rest, ".")
			if !ok {
				return nil, fmt.Errorf("%s: unreadable [mcp_servers] table", path)
			}
			name := tableServerName(rest)
			if !serverNameRe.MatchString(name) {
				return nil, fmt.Errorf("%s: mcp server name %q cannot be disabled by key", path, name)
			}
			seen[name] = struct{}{}
		} else if strings.HasPrefix(inner, "mcp_servers") || strings.HasPrefix(inner, `"mcp_servers"`) || strings.HasPrefix(inner, "'mcp_servers'") {
			return nil, fmt.Errorf("%s: mcp_servers written in a form onett cannot list", path)
		}
	}
	if err := sc.Err(); err != nil {
		return nil, fmt.Errorf("cannot read %s: %w", path, err)
	}
	names := make([]string, 0, len(seen))
	for n := range seen {
		names = append(names, n)
	}
	sort.Strings(names)
	return names, nil
}

// args are the command-line flags that switch the denylist on for the whole process.
func (i *isolation) args() []string {
	if i == nil {
		return nil
	}
	out := []string{"--disable", "hooks"}
	for _, n := range i.servers {
		out = append(out, "-c", "mcp_servers."+n+".enabled=false")
	}
	return out
}

// threadConfig is thread/start's `config` object for the denylist; nil when not isolated.
func (i *isolation) threadConfig() map[string]any {
	if i == nil {
		return nil
	}
	m := map[string]any{"features.hooks": false}
	for _, n := range i.servers {
		m["mcp_servers."+n+".enabled"] = false
	}
	return m
}

// tableServerName is the server name at the start of a table header's remainder (after
// "[mcp_servers."): a bare or a double-quoted key, up to the next dot or the closing bracket.
// A name that does not fit comes back with its quotes or dots, and serverNameRe rejects it.
func tableServerName(rest string) string {
	rest = strings.TrimSpace(rest)
	if q, ok := strings.CutPrefix(rest, `"`); ok {
		name, _, _ := strings.Cut(q, `"`)
		return name
	}
	end := strings.IndexAny(rest, ".]")
	if end < 0 {
		return rest
	}
	return strings.TrimSpace(rest[:end])
}
