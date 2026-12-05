package codex

import (
	"testing"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/stretchr/testify/assert"
)

func TestCommandStartAndEndShareToolID(t *testing.T) {
	p := newParser()
	start := p.parseLine(`{"type":"item.started","item":{"id":"item_2","type":"command_execution","command":"ls","exit_code":null}}`)
	end := p.parseLine(`{"type":"item.completed","item":{"id":"item_2","type":"command_execution","command":"ls","aggregated_output":"a\\n","exit_code":0}}`)
	assert.Len(t, start, 1)
	assert.Len(t, end, 1)
	assert.Equal(t, domain.LogToolUse, start[0].Kind)
	assert.Equal(t, domain.LogToolResult, end[0].Kind)
	assert.Equal(t, "item_2", start[0].ToolID)
	assert.Equal(t, "item_2", end[0].ToolID)
}

func TestFileChangeCarriesToolID(t *testing.T) {
	p := newParser()
	evs := p.parseLine(`{"type":"item.completed","item":{"id":"item_1","type":"file_change","changes":[{"path":"a.txt","kind":"add"}]}}`)
	assert.Len(t, evs, 1)
	assert.Equal(t, domain.LogToolUse, evs[0].Kind)
	assert.Equal(t, "item_1", evs[0].ToolID)
}
