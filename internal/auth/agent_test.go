package auth

import (
	"context"
	"errors"
	"regexp"
	"testing"
)

var hex64 = regexp.MustCompile(`^[0-9a-f]{64}$`)

func TestAgentTokenIsDerivedAndStable(t *testing.T) {
	got := AgentToken("owner-secret")
	if !hex64.MatchString(got) {
		t.Fatalf("AgentToken = %q, want 64 lowercase hex characters", got)
	}
	if got == "owner-secret" {
		t.Fatal("AgentToken returned the owner token itself")
	}
	if again := AgentToken("owner-secret"); again != got {
		t.Errorf("AgentToken changed between calls: %q then %q", got, again)
	}
	if other := AgentToken("other-secret"); other == got {
		t.Error("AgentToken is the same for different owner tokens")
	}
}

func TestProjectConversationTokenIsAuthenticatedAndBound(t *testing.T) {
	base := AgentToken("owner-secret")
	token := ProjectConversationToken(base, "project-a-id", "conversation-a")
	project, conversation, ok := ParseProjectConversationToken(token, base)
	if !ok || project != "project-a-id" || conversation != "conversation-a" {
		t.Fatalf("ParseProjectConversationToken() = %q, %q, %t", project, conversation, ok)
	}
	if _, _, ok := ParseProjectConversationToken(token, AgentToken("other-owner-secret")); ok {
		t.Fatal("token authenticated with a different agent token")
	}
	if _, _, ok := ParseProjectConversationToken(ProjectConversationToken(base, "project-b-id", "conversation-a"), base); !ok {
		t.Fatal("valid alternate scope token did not authenticate")
	}
	if got := ProjectConversationToken(base, "project-a-id", "conversation-b"); got == token {
		t.Fatal("token did not bind its conversation")
	}
	if ProjectConversationToken("", "project-a-id", "conversation-a") != "" {
		t.Fatal("empty base token must not mint authority")
	}
}

func TestProjectWorkerTokenIsAuthenticatedAndBound(t *testing.T) {
	base := WorkerToken("owner-secret")
	token := ProjectWorkerToken(base, "project-a")
	if got, ok := ParseProjectWorkerToken(token, base); !ok || got != "project-a" {
		t.Fatalf("parse = %q, %t", got, ok)
	}
	if _, ok := ParseProjectWorkerToken(token, WorkerToken("other-owner")); ok {
		t.Fatal("authenticated with another worker token")
	}
	if ProjectWorkerToken("", "project-a") != "" {
		t.Fatal("empty base minted authority")
	}
}

func TestSetupCodeDiffersFromAgentToken(t *testing.T) {
	code := SetupCode("owner-secret")
	if !hex64.MatchString(code) {
		t.Fatalf("SetupCode = %q, want 64 lowercase hex characters", code)
	}
	if code == AgentToken("owner-secret") {
		t.Fatal("SetupCode equals AgentToken; the two must be unrelated values")
	}
	if again := SetupCode("owner-secret"); again != code {
		t.Errorf("SetupCode changed between calls: %q then %q", code, again)
	}
}

func TestEmptyOwnerTokenDerivesNothing(t *testing.T) {
	if got := AgentToken(""); got != "" {
		t.Errorf("AgentToken(\"\") = %q, want empty", got)
	}
	if got := SetupCode(""); got != "" {
		t.Errorf("SetupCode(\"\") = %q, want empty", got)
	}
}

func assertRefused(t *testing.T, a PersonAction) {
	t.Helper()
	err := Refused(WithAgent(context.Background(), AgentAllowances{}), a)
	if err == nil {
		t.Fatalf("Refused(agent, %q) = nil, want ErrPersonOnly", a)
	}
	if !errors.Is(err, ErrPersonOnly) {
		t.Errorf("Refused(agent, %q) = %v, want an error wrapping ErrPersonOnly", a, err)
	}
	if err := Refused(context.Background(), a); err != nil {
		t.Errorf("Refused(person, %q) = %v, want nil", a, err)
	}
}

func TestAgentTokenCannotApproveMerge(t *testing.T) { assertRefused(t, ApproveMerge) }

func TestAgentTokenCannotResumeFactory(t *testing.T) { assertRefused(t, ResumeFactory) }

func TestAgentTokenCannotResumeProject(t *testing.T) { assertRefused(t, ResumeProject) }

func TestAgentTokenCannotChangePausedGoal(t *testing.T) { assertRefused(t, ChangePausedGoal) }

func TestAgentTokenCannotRunLoop(t *testing.T) { assertRefused(t, RunLoop) }

func TestAgentTokenCannotResetGoalBudget(t *testing.T) { assertRefused(t, ResetGoalBudget) }

func TestAgentTokenCannotWriteConversation(t *testing.T) { assertRefused(t, WriteConversation) }

func TestAgentTokenCannotRetryDenied(t *testing.T) { assertRefused(t, RetryDenied) }

func TestRefusedAllowsUnlistedAction(t *testing.T) {
	if err := Refused(WithAgent(context.Background(), AgentAllowances{}), PersonAction("not_listed")); err != nil {
		t.Errorf("Refused for an unlisted action = %v, want nil", err)
	}
}

func TestIsAgent(t *testing.T) {
	if IsAgent(context.Background()) {
		t.Error("IsAgent(background) = true, want false")
	}
	if !IsAgent(WithAgent(context.Background(), AgentAllowances{})) {
		t.Error("IsAgent(WithAgent) = false, want true")
	}
}

func TestOwnerSettingLiftsApproveMerge(t *testing.T) {
	ctx := context.Background()
	if err := Refused(WithAgent(ctx, AgentAllowances{ApproveMerges: true}), ApproveMerge); err != nil {
		t.Errorf("Refused with ApproveMerges = %v, want nil", err)
	}
	for _, al := range []AgentAllowances{{Resume: true}, {}} {
		if err := Refused(WithAgent(ctx, al), ApproveMerge); !errors.Is(err, ErrPersonOnly) {
			t.Errorf("Refused(%+v, ApproveMerge) = %v, want an error wrapping ErrPersonOnly", al, err)
		}
	}
}

func TestOwnerSettingLiftsResumes(t *testing.T) {
	ctx := context.Background()
	for _, a := range []PersonAction{ResumeFactory, ResumeProject, ChangePausedGoal} {
		if err := Refused(WithAgent(ctx, AgentAllowances{Resume: true}), a); err != nil {
			t.Errorf("Refused(Resume, %q) = %v, want nil", a, err)
		}
		if err := Refused(WithAgent(ctx, AgentAllowances{ApproveMerges: true}), a); !errors.Is(err, ErrPersonOnly) {
			t.Errorf("Refused(ApproveMerges, %q) = %v, want an error wrapping ErrPersonOnly", a, err)
		}
	}
}

func TestOwnerSettingsNeverLiftTheOtherActions(t *testing.T) {
	ctx := WithAgent(context.Background(), AgentAllowances{ApproveMerges: true, Resume: true})
	for _, a := range []PersonAction{RunLoop, ResetGoalBudget, WriteConversation, RetryDenied} {
		if err := Refused(ctx, a); !errors.Is(err, ErrPersonOnly) {
			t.Errorf("Refused(all settings on, %q) = %v, want an error wrapping ErrPersonOnly", a, err)
		}
	}
}
