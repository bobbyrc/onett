package codex

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/harness"
)

func TestTurnInputsAddsLocalImagesAfterText(t *testing.T) {
	got := turnInputs("look", []string{"/a.png", "/b.jpg"})
	assert.Equal(t, []userInput{
		{Type: "text", Text: "look"},
		{Type: "localImage", Path: "/a.png"},
		{Type: "localImage", Path: "/b.jpg"},
	}, got)
	assert.Equal(t, []userInput{{Type: "text", Text: "x"}}, turnInputs("x", nil))
}

func TestTurnStartCarriesImagesOnFirstAndLaterTurns(t *testing.T) {
	s := newAppSession(harness.Config{}, testSpec())
	first, err := s.encodeTurnImages("one", []string{"/a.png"})
	require.NoError(t, err)
	assert.Contains(t, string(first), `"initialize"`)
	// The queued first turn keeps its images until the thread exists.
	require.NotNil(t, s.queued)
	assert.Equal(t, []string{"/a.png"}, s.queued.images)

	s.mu.Lock()
	s.state, s.threadID = stIdle, "th"
	s.mu.Unlock()
	b, err := s.encodeTurnImages("two", []string{"/b.png"})
	require.NoError(t, err)
	sent := decodeSent(t, b)
	require.Len(t, sent, 1)
	assert.Equal(t, "turn/start", sent[0].Method)
	assert.Equal(t, []any{
		map[string]any{"type": "text", "text": "two"},
		map[string]any{"type": "localImage", "path": "/b.png"},
	}, sent[0].Params["input"])
}
