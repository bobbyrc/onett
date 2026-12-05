package codex

import (
	"testing"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestChoicesRegisterModels(t *testing.T) {
	c := harness.ChoicesFor(harnessType)
	if len(c.Models) == 0 {
		t.Fatal("codex registers no models, so the model picker is empty on a fresh install")
	}
	seen := map[string]bool{}
	for _, m := range c.Models {
		if m.Value == "" || m.Label == "" {
			t.Errorf("model %+v needs a value and a label", m)
		}
		if seen[m.Value] {
			t.Errorf("model %q listed twice", m.Value)
		}
		seen[m.Value] = true
	}
	for _, want := range []string{"gpt-6.2-sol", "gpt-6.2-astra"} {
		if !seen[want] {
			t.Errorf("model %q missing", want)
		}
	}
}
