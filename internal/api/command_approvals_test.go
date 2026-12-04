package api

import (
	"context"
	"net/http"
	"testing"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/stretchr/testify/require"
)

func TestCommandDecisionRequiresOwnerSessionAndStrictBody(t *testing.T) {
	x := newHarness(t)
	path := "/api/v1/approvals/cmd-1/command-decision"
	for _, tc := range []struct {
		name string
		opts []reqOpt
		want int
	}{
		{"unauthenticated", nil, http.StatusUnauthorized},
		{"operator", []reqOpt{withCookie(x.newUserSession(t, "operator", domain.RoleOperator))}, http.StatusForbidden},
		{"owner bearer token", []reqOpt{withToken(testToken)}, http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rec := x.authReq(t, http.MethodPost, path, `{"decision":"approve"}`, tc.opts...)
			require.Equal(t, tc.want, rec.Code)
		})
	}
	owner := withCookie(x.newUserSession(t, "owner", domain.RoleOwner))
	crossOriginOwner := []reqOpt{owner, withHeader("Origin", "https://attacker.example")}
	rec := x.authReq(t, http.MethodPost, path, `{"decision":"approve"}`, crossOriginOwner...)
	require.Equal(t, http.StatusForbidden, rec.Code)
	for _, body := range []string{`{}`, `{"decision":"approve","extra":true}`, `{"decision":"accept"}`, `{"decision":"decline","decision":"approve"}`, `{"Decision":"approve"}`, `{"decision":"approve","Decision":"decline"}`} {
		rec := x.authReq(t, http.MethodPost, path, body, owner)
		require.Equal(t, http.StatusBadRequest, rec.Code, body)
	}
	rec = x.authReq(t, http.MethodPost, path, `{"decision":"approve"}`, owner)
	require.Equal(t, http.StatusOK, rec.Code)
}

func TestGenericApprovalDecisionRejectsCommandKind(t *testing.T) {
	x := newHarness(t)
	_, err := x.st.CreateApproval(context.Background(), domain.Approval{ID: "cmd-1", Project: "demo", Kind: "command", Status: domain.ApprovalPending})
	require.NoError(t, err)
	owner := withCookie(x.newUserSession(t, "owner", domain.RoleOwner))
	rec := x.authReq(t, http.MethodPost, "/api/v1/approvals/cmd-1/decide", `{"approve":true}`, owner)
	require.Equal(t, http.StatusNotFound, rec.Code)
}

func TestVisibleApprovalsHidesUnreconciledCommandRows(t *testing.T) {
	controller := &fakeCtl{hiddenApprovals: map[string]bool{"cmd-1": true}}
	rows := []domain.Approval{
		{ID: "cmd-1", Kind: "command", Status: domain.ApprovalPending},
		{ID: "merge-1", Kind: "merge", Status: domain.ApprovalPending},
	}
	got := visibleApprovals(controller, rows)
	require.Len(t, got, 1)
	require.Equal(t, "merge-1", got[0].ID)
}
