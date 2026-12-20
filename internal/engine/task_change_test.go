package engine

import (
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/scm"
	"github.com/bobbyrc/onett/internal/store"
)

func TestTaskChangeReportsFilesAndChecksAfterShepherdPass(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.fake.SetChecks(task.PRNumber,
		scm.Check{Name: "lint", Status: scm.CheckPassed, Duration: 12 * time.Second},
		scm.Check{Name: "test", Status: scm.CheckRunning})
	env.fake.SetCI(task.PRNumber, scm.CIPending)

	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != env.head {
		t.Fatalf("HeadSHA = %q, want %q", got.HeadSHA, env.head)
	}
	if want := []domain.TaskChangeFile{{Path: "notes.txt", Additions: 1, Deletions: 0}}; !reflect.DeepEqual(got.Files, want) {
		t.Fatalf("Files = %+v, want %+v", got.Files, want)
	}
	if got.FilesTruncated {
		t.Fatal("FilesTruncated = true for one file")
	}
	if want := []domain.TaskCheck{{Name: "lint", Status: "passed", DurationMS: 12000}, {Name: "test", Status: "running"}}; !reflect.DeepEqual(got.Checks, want) {
		t.Fatalf("Checks = %+v, want %+v", got.Checks, want)
	}
}

func TestTaskChangeUnknownTaskIsNotFound(t *testing.T) {
	env, _ := lpShepherdEnv(t, lpNotesFile)

	_, err := env.e.TaskChange(env.ctx, "nope")
	if !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("err = %v, want store.ErrNotFound", err)
	}
}

func TestTaskChangeBeforeAnyShepherdPassKnowsNothing(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != "" || got.Files != nil || got.Checks != nil {
		t.Fatalf("TaskChange = %+v, want nothing known before a pass", got)
	}
}

func TestTaskChangeChecksNilWhenCodeHostReportsNone(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.fake.SetCI(task.PRNumber, scm.CIPending)

	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Checks != nil {
		t.Fatalf("Checks = %+v, want nil when the code host reports none", got.Checks)
	}
	if got.Files == nil {
		t.Fatal("Files = nil, want the files read by the pass")
	}
}

func TestTaskChangeDropsChecksWhenThePRCannotBeRead(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.fake.SetChecks(task.PRNumber, scm.Check{Name: "lint", Status: scm.CheckPassed})
	env.fake.SetCI(task.PRNumber, scm.CIPending)
	env.run(loopPRShepherd)

	env.fake.GetErr = errors.New("gh down")
	// The pass fails on the unreadable PR by design; the error is not what this test checks.
	_ = env.e.RunLoop(env.ctx, loopPRShepherd, "demo")

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Checks != nil {
		t.Fatalf("Checks = %+v, want unknown (nil) after the PR could not be read", got.Checks)
	}
	if want := []domain.TaskChangeFile{{Path: "notes.txt", Additions: 1, Deletions: 0}}; !reflect.DeepEqual(got.Files, want) {
		t.Fatalf("Files = %+v, want the files of the same head kept", got.Files)
	}
	if got.HeadSHA != env.head {
		t.Fatalf("HeadSHA = %q, want %q", got.HeadSHA, env.head)
	}
}

func TestTaskChangeForgetsFilesOfAnOldHead(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.run(loopPRShepherd)

	newHead := env.addCommit(t, map[string]string{"more.txt": "x\n"})
	env.fake.PRs[task.PRNumber].Mergeable = "unknown"
	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != newHead {
		t.Fatalf("HeadSHA = %q, want the new head %q", got.HeadSHA, newHead)
	}
	if got.Files != nil {
		t.Fatalf("Files = %+v, want nil for the new head before its diff is read", got.Files)
	}
}

func TestTaskChangeTruncatesFiles(t *testing.T) {
	files := map[string]string{}
	for i := range maxChangeFiles + 5 {
		files[fmt.Sprintf("f%03d.txt", i)] = "x\n"
	}
	env, task := lpShepherdEnv(t, files)
	env.fake.SetCI(task.PRNumber, scm.CIPending)

	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Files) != maxChangeFiles {
		t.Fatalf("len(Files) = %d, want %d", len(got.Files), maxChangeFiles)
	}
	if !got.FilesTruncated {
		t.Fatal("FilesTruncated = false, want true")
	}
}

func TestTaskChangeKnownForTaskAwaitingApproval(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	lpSetTask(t, env, task.ID, func(x *domain.Task) { x.Status = domain.TaskAwaitingApproval })
	if _, err := env.st.CreateApproval(env.ctx, domain.Approval{
		TaskID: task.ID, Project: "demo", Kind: "merge", Title: "Merge: Add notes",
		HeadSHA: env.head, Status: domain.ApprovalPending,
	}); err != nil {
		t.Fatal(err)
	}

	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != env.head {
		t.Fatalf("HeadSHA = %q, want %q", got.HeadSHA, env.head)
	}
	if want := []domain.TaskChangeFile{{Path: "notes.txt", Additions: 1, Deletions: 0}}; !reflect.DeepEqual(got.Files, want) {
		t.Fatalf("Files = %+v, want %+v", got.Files, want)
	}
	if st := env.task(task.ID).Status; st != domain.TaskAwaitingApproval {
		t.Fatalf("status = %s, want awaiting_approval", st)
	}
}

func TestTaskChangeForgottenWhenTaskLeavesReview(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.run(loopPRShepherd)
	pr := env.fake.PRs[task.PRNumber]
	pr.State = "merged"
	pr.MergeSHA = "external-sha"

	// The first pass merges the task; the second pass prunes its entry before it reads tasks.
	env.run(loopPRShepherd)
	env.run(loopPRShepherd)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != "" || got.Files != nil || got.Checks != nil {
		t.Fatalf("TaskChange = %+v, want nothing once the task left review", got)
	}
}

func TestTaskChangeEmptyOnceTaskLeftReviewEvenWithoutAPass(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.fake.SetCI(task.PRNumber, scm.CIPending)
	env.run(loopPRShepherd)

	// The task is blocked, but no pass runs to prune its entry (a paused project is not read).
	lpSetTask(t, env, task.ID, func(x *domain.Task) { x.Status = domain.TaskBlocked })

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSHA != "" || got.Files != nil || got.Checks != nil {
		t.Fatalf("TaskChange = %+v, want nothing once the task left review", got)
	}
}

func TestTaskChangeChecksUnknownWhenReadingIsOld(t *testing.T) {
	env, task := lpShepherdEnv(t, lpNotesFile)
	env.fake.SetChecks(task.PRNumber, scm.Check{Name: "lint", Status: scm.CheckPassed})
	env.fake.SetCI(task.PRNumber, scm.CIPending)
	env.run(loopPRShepherd)

	// An hour passes with no shepherd pass (a paused project): the checks read then are stale.
	env.now = env.now.Add(time.Hour)

	got, err := env.e.TaskChange(env.ctx, task.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Checks != nil {
		t.Fatalf("Checks = %+v, want unknown (nil) for a reading an hour old", got.Checks)
	}
	if want := []domain.TaskChangeFile{{Path: "notes.txt", Additions: 1, Deletions: 0}}; !reflect.DeepEqual(got.Files, want) {
		t.Fatalf("Files = %+v, want %+v kept", got.Files, want)
	}
	if got.HeadSHA != env.head {
		t.Fatalf("HeadSHA = %q, want %q", got.HeadSHA, env.head)
	}
}
