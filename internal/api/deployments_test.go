package api

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/domain"
)

func TestListDeploymentsLinksMatchingIncidentTask(t *testing.T) {
	x := newHarness(t)
	ctx := context.Background()
	started := time.Now()
	for _, d := range []domain.Deployment{
		{ID: "historical", Project: "onett", State: domain.DeployRolledBack, Ref: "abc", ProviderID: "local", StartedAt: started, UpdatedAt: started},
		{ID: "missing", Project: "onett", State: domain.DeployFailed, Ref: "def", ProviderID: "local", StartedAt: started, UpdatedAt: started},
		{ID: "wrong-project", Project: "onett", State: domain.DeployFailed, Ref: "ghi", ProviderID: "local", StartedAt: started, UpdatedAt: started},
	} {
		_, err := x.st.CreateDeployment(ctx, d)
		require.NoError(t, err)
	}
	incident, err := x.st.CreateTask(ctx, domain.Task{
		Project: "onett", Kind: domain.KindIncident, Title: "historical incident", Status: domain.TaskDone,
		Source: "deploy", SourceRef: "deploy:historical", CreatedAt: started, UpdatedAt: started,
	})
	require.NoError(t, err)
	_, err = x.st.CreateTask(ctx, domain.Task{
		Project: "another-project", Kind: domain.KindIncident, Title: "wrong project", Status: domain.TaskDone,
		Source: "deploy", SourceRef: "deploy:wrong-project", CreatedAt: started, UpdatedAt: started,
	})
	require.NoError(t, err)
	merged, err := x.st.CreateTask(ctx, domain.Task{
		Project: "onett", Kind: domain.KindFeature, Title: "merged", Status: domain.TaskMerged,
		Source: "api", CreatedAt: started, UpdatedAt: started,
	})
	require.NoError(t, err)
	_, err = x.st.UpdateDeployment(ctx, "historical", func(d *domain.Deployment) error { d.TaskID = merged.ID; return nil })
	require.NoError(t, err)

	rec := x.call(t, http.MethodGet, "/api/v1/deployments?project=onett", "")
	require.Equal(t, http.StatusOK, rec.Code)
	var rows []map[string]any
	decode(t, rec, &rows)
	byID := make(map[string]map[string]any, len(rows))
	for _, row := range rows {
		byID[row["id"].(string)] = row
	}
	require.Equal(t, incident.ID, byID["historical"]["incident_task_id"])
	require.Equal(t, merged.ID, byID["historical"]["task_id"])
	require.NotContains(t, byID["missing"], "incident_task_id")
	require.NotContains(t, byID["wrong-project"], "incident_task_id")
}
