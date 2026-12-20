// Package scm talks to the code host (pull requests, issues, CI status). scm/github implements
// it with the gh CLI.
package scm

import (
	"context"
	"errors"
	"time"
)

type PRSpec struct {
	Head   string // branch name
	Base   string
	Title  string
	Body   string
	Labels []string
	Draft  bool
}

type CIState string

const (
	CINone    CIState = "none" // no checks configured
	CIPending CIState = "pending"
	CISuccess CIState = "success"
	CIFailure CIState = "failure"
)

// CheckStatus is the result of one CI check.
type CheckStatus string

const (
	CheckPassed  CheckStatus = "passed"
	CheckFailed  CheckStatus = "failed"
	CheckRunning CheckStatus = "running"
	CheckSkipped CheckStatus = "skipped"
)

// Check is one CI check on a PR's head commit. Duration is zero when the code host does not say
// how long it ran, or it has not finished.
type Check struct {
	Name     string
	Status   CheckStatus
	Duration time.Duration
}

type PR struct {
	Number     int
	URL        string
	State      string // "open", "closed", "merged"
	HeadBranch string
	HeadSHA    string
	MergeSHA   string
	Mergeable  string // "mergeable", "conflicting", "unknown"
	CI         CIState
	FailingCI  []string // names of failing checks
	// Checks are the checks on the head commit. Nil means the code host does not report them;
	// empty and non-nil means it reports that there are none.
	Checks []Check
	Labels []string
}

type Issue struct {
	Number int
	URL    string
	Title  string
	Body   string
	State  string // "open", "closed"
	Labels []string
	Author string
	// AuthorAssociation is GitHub's author association for the issue as-is (OWNER, MEMBER,
	// COLLABORATOR, CONTRIBUTOR, NONE, ...). Only ListOpenedIssues fills it.
	AuthorAssociation string
	CreatedAt         time.Time
	UpdatedAt         time.Time
	Comments          []IssueComment
}

// IssueComment is one comment on an issue. Association is GitHub's authorAssociation as-is
// (OWNER, MEMBER, COLLABORATOR, CONTRIBUTOR, NONE, ...).
type IssueComment struct {
	Author      string
	Association string
	Body        string
	CreatedAt   time.Time
}

type IssueSpec struct {
	Title  string
	Body   string
	Labels []string
}

// ErrCIRunning is returned by CILog while a CI run of the PR's head commit has not ended. The
// log of such a run cannot be read yet, not even for a job in it that has already failed.
var ErrCIRunning = errors.New("CI is still running")

// ErrNoRepository means a project has no code-host repository (its repo is a path or not
// owner/name), so no pull request can ever be opened for it. Retrying cannot fix it.
var ErrNoRepository = errors.New("no GitHub repository; pull requests need one")

// SCM is scoped to one repository ("owner/name").
type SCM interface {
	OpenPR(ctx context.Context, spec PRSpec) (PR, error)
	GetPR(ctx context.Context, number int) (PR, error)
	// FindPR returns the open PR for head branch, or ok=false.
	FindPR(ctx context.Context, head string) (pr PR, ok bool, err error)
	// UpdatePRBody replaces the description of PR number.
	UpdatePRBody(ctx context.Context, number int, body string) error
	// MergePR squash-merges and deletes the branch. When headSHA is non-empty the merge only
	// happens if the PR head is still that commit (the one CI, review and policy approved).
	MergePR(ctx context.Context, number int, headSHA string) error
	// CILog returns a tail of the failing checks' logs, for the agent fixing them. It returns
	// ErrCIRunning while a CI run of the head commit has not ended and its log cannot be read yet.
	CILog(ctx context.Context, number int, maxBytes int) (string, error)

	ListIssues(ctx context.Context, label string, state string) ([]Issue, error)
	// ListOpenedIssues returns the open issues (never pull requests) created after since, oldest
	// first, with AuthorAssociation set. It reads at most the 100 newest open issues.
	ListOpenedIssues(ctx context.Context, since time.Time) ([]Issue, error)
	// SearchIssues runs a code-host search scoped to this repo (used to dedupe friction).
	SearchIssues(ctx context.Context, query string) ([]Issue, error)
	CreateIssue(ctx context.Context, spec IssueSpec) (Issue, error)
	CommentIssue(ctx context.Context, number int, body string) error
	// CloseIssue closes an issue as completed with a comment (no-op if already closed).
	CloseIssue(ctx context.Context, number int, comment string) error
	EditLabels(ctx context.Context, number int, add, remove []string) error
}

// MentionQuoter is implemented by a code host that notifies the people named in text pushed to
// it. QuoteMentions returns s changed so that no @name in it notifies anyone. The engine passes
// commit messages made from agent text through it; an SCM that does not implement it gets the
// text unchanged.
type MentionQuoter interface {
	QuoteMentions(s string) string
}
