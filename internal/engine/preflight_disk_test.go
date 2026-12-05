package engine

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPreflightHoldsRunsWhileDiskIsLow(t *testing.T) {
	e, p, n, clock := newPreflightEngine(t, func(string) error { return nil })
	e.cfg.Limits.MinFreeDisk = 5 << 30
	free := uint64(1 << 30)
	e.pre.freeBytes = func(string) (uint64, error) { return free, nil }

	res := e.checkPreflight(context.Background(), p)
	require.False(t, res.OK, "1GB free is below the 5GB minimum")
	assert.Equal(t, p.Path, res.Path)
	assert.Contains(t, res.Error, "1.0GB free")
	assert.Contains(t, res.Fix, "free space")
	assert.Equal(t, 1, n.count(), "one notice per episode")

	free = 6 << 30
	*clock = clock.Add(time.Minute)
	assert.True(t, e.checkPreflight(context.Background(), p).OK, "runs resume once space is freed")
}
