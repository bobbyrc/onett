// The config audit preview reads a synthetic config and prints its effective policy and loops.
// It never starts the engine or connects to a running factory.
package main

import (
	"context"
	"encoding/json"
	"io"
	"os"
	"time"

	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/engine"
	"github.com/bobbyrc/onett/internal/events"
	"github.com/bobbyrc/onett/internal/harness"
	_ "github.com/bobbyrc/onett/internal/harness/agy"
	_ "github.com/bobbyrc/onett/internal/harness/claude"
	_ "github.com/bobbyrc/onett/internal/harness/codex"
	"github.com/bobbyrc/onett/internal/policy"
	"github.com/bobbyrc/onett/internal/scm"
	"github.com/bobbyrc/onett/internal/store/sqlite"
	"github.com/bobbyrc/onett/internal/workspace"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) > 1 {
		switch os.Args[1] {
		case "preview":
			preview()
		case "save-feedback":
			saveFeedback()
		default:
			panic("expected preview or save-feedback")
		}
		return
	}
	choices := map[string]harness.Choices{}
	for _, typ := range config.HarnessTypes {
		c := harness.ChoicesFor(typ)
		if len(c.Models)+len(c.Efforts)+len(c.PermissionModes) > 0 {
			choices[typ] = c
		}
	}
	check(json.NewEncoder(os.Stdout).Encode(map[string]any{
		"schema": config.Schema(), "default_routing": config.DefaultRouting(), "harness_choices": choices,
	}))
}

func preview() {
	ctx := context.Background()
	data, err := io.ReadAll(os.Stdin)
	check(err)
	cfg, err := config.Parse(data, "")
	check(err)
	st, err := sqlite.Open(":memory:")
	check(err)
	defer st.Close()

	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC)
	for _, project := range cfg.ProjectNames() {
		check(st.SaveLoopState(ctx, domain.LoopState{
			Name: "issue_intake", Project: project, LastRunAt: now.Add(-time.Minute),
		}))
	}
	e, err := engine.New(engine.Deps{
		Config: cfg, Store: st, Bus: events.NewBus(st, nil), Workspaces: &workspace.Manager{},
		SCMFor: func(*config.Project) (scm.SCM, error) { panic("unexpected SCM call") },
		HarnessFor: func(string, config.Harness) (harness.Harness, error) {
			panic("unexpected harness call")
		},
		Now: func() time.Time { return now },
	})
	check(err)
	decision := policy.Evaluate(cfg.PolicyFor("home-lab"), policy.Input{AgentRisk: domain.RiskHigh})
	check(json.NewEncoder(os.Stdout).Encode(map[string]any{
		"loops": e.Loops(ctx), "high_risk": decision,
	}))
}

// saveFeedback checks the isolated limits and server edits without writing a file.
func saveFeedback() {
	var edit struct {
		Before json.RawMessage
		After  json.RawMessage
	}
	check(json.NewDecoder(os.Stdin).Decode(&edit))
	before, err := config.Parse(edit.Before, "")
	check(err)
	after, err := config.Parse(edit.After, "")
	if err != nil {
		check(json.NewEncoder(os.Stdout).Encode(map[string]any{"problems": config.ProblemsFrom(err)}))
		return
	}
	check(json.NewEncoder(os.Stdout).Encode(map[string]any{
		"restart_required": config.RestartRequired(before, after),
	}))
}
