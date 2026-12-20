package engine

import (
	"context"
	"slices"
	"time"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/policy"
	"github.com/bobbyrc/onett/internal/scm"
)

// maxChangeFiles caps the changed files kept and returned per task.
const maxChangeFiles = 200

// taskChangeEntry is one task's change with the project it belongs to, so a project's shepherd
// pass can drop the entries of tasks it no longer works on.
type taskChangeEntry struct {
	project string
	change  domain.TaskChange
	// readAt is when the pull request was last read; checks older than a few passes are not shown.
	readAt time.Time
}

// TaskChange implements api.Controller. It answers only from what the shepherd last read, so a
// request never waits on the code host. The file paths and check names in it come from the pull
// request and are for people to read: nothing here puts them in an agent's prompt.
func (e *Engine) TaskChange(ctx context.Context, taskID string) (domain.TaskChange, error) {
	t, err := e.d.Store.GetTask(ctx, taskID)
	if err != nil {
		return domain.TaskChange{}, err
	}
	// A task that left review keeps its entry until the next shepherd pass prunes it, and that
	// pass may not run (a paused project), so the status is checked here.
	if !slices.Contains(shepherdStatuses, t.Status) {
		return domain.TaskChange{}, nil
	}
	e.changeMu.Lock()
	entry := e.changes[taskID]
	e.changeMu.Unlock()
	if e.d.Now().Sub(entry.readAt) > e.changeChecksMaxAge(entry.project) {
		entry.change.Checks = nil
	}
	return entry.change, nil
}

// changeChecksMaxAge is how old a reading of the checks may be and still be shown: three
// shepherd passes. The shepherd does not run for a paused project, and a check can fail in the
// meantime, so an old "passed" is shown as unknown instead. Files are kept: they belong to the
// head commit returned with them, which does not change.
func (e *Engine) changeChecksMaxAge(project string) time.Duration {
	return 3 * loopSettingsFor(e.Config().LoopsFor(project), loopPRShepherd).Every.Duration
}

// noteChangePR records the head and checks of a pull request the shepherd just read. Files read
// for another head are dropped: they describe a commit the PR no longer points at.
func (e *Engine) noteChangePR(project, taskID string, pr scm.PR) {
	var checks []domain.TaskCheck
	if pr.Checks != nil {
		checks = make([]domain.TaskCheck, 0, len(pr.Checks))
		for _, c := range pr.Checks {
			checks = append(checks, domain.TaskCheck{
				Name: c.Name, Status: string(c.Status), DurationMS: c.Duration.Milliseconds(),
			})
		}
	}
	now := e.d.Now()
	e.changeMu.Lock()
	defer e.changeMu.Unlock()
	entry := e.changes[taskID]
	if entry.change.HeadSHA != pr.HeadSHA {
		entry.change = domain.TaskChange{HeadSHA: pr.HeadSHA}
	}
	entry.project = project
	entry.readAt = now
	entry.change.Checks = checks
	e.changes[taskID] = entry
}

// forgetChangeChecks marks a task's checks unknown after its pull request could not be read: the
// last answer may be out of date, and an owner deciding on a merge must not take it as current.
// The files stay, because they belong to the head commit recorded with them.
func (e *Engine) forgetChangeChecks(taskID string) {
	e.changeMu.Lock()
	defer e.changeMu.Unlock()
	if entry, ok := e.changes[taskID]; ok {
		entry.change.Checks = nil
		e.changes[taskID] = entry
	}
}

// noteChangeFiles records the files of head, unless the task's entry has moved to another head.
func (e *Engine) noteChangeFiles(taskID, head string, files []policy.FileChange) {
	out := make([]domain.TaskChangeFile, 0, min(len(files), maxChangeFiles))
	for _, f := range files[:min(len(files), maxChangeFiles)] {
		out = append(out, domain.TaskChangeFile{Path: f.Path, Additions: f.Added, Deletions: f.Deleted})
	}
	e.changeMu.Lock()
	defer e.changeMu.Unlock()
	entry, ok := e.changes[taskID]
	if !ok || entry.change.HeadSHA != head {
		return
	}
	entry.change.Files = out
	entry.change.FilesTruncated = len(files) > maxChangeFiles
	e.changes[taskID] = entry
}

// ensureChangeFiles reads the diff of head once for a task whose files are not known, which is a
// task that was already waiting for approval when onett started. A failure only leaves the
// files unknown; the next pass tries again.
func (e *Engine) ensureChangeFiles(ctx context.Context, p *config.Project, taskID, head string) {
	e.changeMu.Lock()
	entry := e.changes[taskID]
	e.changeMu.Unlock()
	if entry.change.HeadSHA == head && entry.change.Files != nil {
		return
	}
	files, err := e.d.Workspaces.Diff(ctx, e.repoFor(p), p.DefaultBranch, head)
	if err != nil {
		e.d.Logger.Warn("could not read the changed files for the approval view", "task", taskID, "err", err)
		return
	}
	e.noteChangeFiles(taskID, head, files)
}

// pruneChanges drops project's entries for tasks the shepherd no longer works on.
func (e *Engine) pruneChanges(project string, tasks []domain.Task) {
	keep := make(map[string]bool, len(tasks))
	for _, t := range tasks {
		keep[t.ID] = true
	}
	e.changeMu.Lock()
	defer e.changeMu.Unlock()
	for id, entry := range e.changes {
		if entry.project == project && !keep[id] {
			delete(e.changes, id)
		}
	}
}
