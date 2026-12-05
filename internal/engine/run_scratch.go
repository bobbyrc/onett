package engine

import (
	"context"
	"errors"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/bobbyrc/onett/internal/store"
)

// scratchDirName is the directory under data_dir that holds each run's scratch directory.
const scratchDirName = "scratch"

// runScratchDir is the scratch directory of run runID, given to its agent as $ONETT_SCRATCH: a
// place outside the worktree for disposable copies (a base checkout for screenshots, with its
// own node_modules). Agents never delete it, since some harnesses refuse `rm -rf`, which blocks
// the task; onett removes it when the run ends (endRunScratch), or at the next sweep if onett
// stopped first (sweepRunScratch).
func (e *Engine) runScratchDir(runID string) string {
	return filepath.Join(e.Config().Server.DataDir, scratchDirName, runID)
}

// endRunScratch is deferred by runTask and resumeTask. When the run has ended, its own scratch
// directory goes, and so do any that runs before it left behind. They also return when onett
// stops while the agent keeps going (it is reattached later); that run's row has not ended, and
// its scratch stays.
func (e *Engine) endRunScratch(ctx context.Context, runID string) {
	if run, err := e.d.Store.GetRun(ctx, runID); err == nil && run.EndedAt != nil {
		if err := os.RemoveAll(e.runScratchDir(runID)); err != nil {
			e.d.Logger.Warn("remove run scratch", "run", runID, "err", err)
		}
	}
	e.sweepRunScratch(ctx)
}

// sweepRunScratch removes the scratch directories of runs that have ended. Unlike a worktree, a
// scratch directory never holds the agent's work (that is committed from the worktree), so it
// goes as soon as its run is over, whatever the task's status. A run still registered as live,
// one whose row has not ended (it may be reattached after a restart), and a directory that is
// not a known run are kept. Problems are logged, never returned: this is housekeeping.
func (e *Engine) sweepRunScratch(ctx context.Context) {
	dir := filepath.Join(e.Config().Server.DataDir, scratchDirName)
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return
	}
	if err != nil {
		e.d.Logger.Warn("read scratch directory", "dir", dir, "err", err)
		return
	}
	for _, ent := range entries {
		if ctx.Err() != nil {
			return
		}
		runID := ent.Name()
		if !ent.IsDir() || filepath.Base(runID) != runID {
			continue
		}
		e.runsMu.Lock()
		_, live := e.active[runID]
		e.runsMu.Unlock()
		if live {
			continue
		}
		run, err := e.d.Store.GetRun(ctx, runID)
		if errors.Is(err, store.ErrNotFound) {
			continue
		}
		if err != nil {
			e.d.Logger.Warn("read run for scratch sweep", "run", runID, "err", err)
			continue
		}
		if run.EndedAt == nil {
			continue
		}
		if err := os.RemoveAll(filepath.Join(dir, runID)); err != nil {
			e.d.Logger.Warn("remove run scratch", "run", runID, "err", err)
		}
	}
}
