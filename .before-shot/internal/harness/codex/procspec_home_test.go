package codex

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/harness"
)

// The rollout is looked up in the CODEX_HOME the session ran with, whether it comes from the
// harness config or from the spec, not only in ~/.codex.
func TestProcSpecReadsRolloutFromConfiguredCodexHome(t *testing.T) {
	home := installRollout(t, "rollout_resumed.jsonl", "thread-resumed")
	cases := map[string]struct {
		cfg  harness.Config
		spec harness.Spec
	}{
		"config env": {cfg: harness.Config{Env: map[string]string{"CODEX_HOME": home}}},
		"spec env":   {spec: harness.Spec{Env: map[string]string{"CODEX_HOME": home}}},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			r := &runner{cfg: c.cfg}
			ps, _ := r.procSpec(c.spec)
			ps.ParseLine(`{"type":"thread.started","thread_id":"thread-resumed"}`)
			ps.ParseLine(`{"type":"turn.completed","usage":{"input_tokens":140371,"cached_input_tokens":99000,"cache_write_input_tokens":100,"output_tokens":160}}`)
			res, err := ps.OnExit(0, nil)
			require.NoError(t, err)
			assert.Equal(t, int64(80709), res.InputTokens)
			assert.Equal(t, int64(40371), res.ContextTokens)
		})
	}
}
