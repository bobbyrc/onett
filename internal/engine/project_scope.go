package engine

import (
	"context"
	"fmt"
	"sort"

	"github.com/bobbyrc/onett/internal/api"
	"github.com/bobbyrc/onett/internal/config"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

func configuredProjectIdentities(cfg *config.Config) []domain.ProjectIdentity {
	if cfg == nil {
		return nil
	}
	names := cfg.ProjectNames()
	sort.Strings(names)
	projects := make([]domain.ProjectIdentity, 0, len(names))
	for _, name := range names {
		p := cfg.Projects[name]
		projects = append(projects, domain.ProjectIdentity{Name: name, Repo: p.Repo, Path: p.Path})
	}
	return projects
}

// validateChatProject returns the stored conversation and resolves its immutable project scope.
// Conversations created before project scope was added keep their original Factory behavior.
func (e *Engine) validateChatProject(ctx context.Context, conv domain.Conversation) (domain.Conversation, error) {
	stored, err := e.d.Store.GetConversation(ctx, conv.ID)
	if err != nil {
		return domain.Conversation{}, err
	}
	if stored.TaskID != "" {
		return domain.Conversation{}, fmt.Errorf("%w: conversation %s", store.ErrNotFound, conv.ID)
	}
	if conv.ProjectID != "" && stored.ProjectID != conv.ProjectID {
		return domain.Conversation{}, fmt.Errorf("%w: conversation scope changed", api.ErrConflict)
	}
	conv = stored
	if conv.ProjectID == "" {
		return conv, nil
	}
	identity, err := e.d.Store.GetProjectIdentityByID(ctx, conv.ProjectID)
	if err != nil {
		return domain.Conversation{}, err
	}
	if identity.Archived {
		return domain.Conversation{}, fmt.Errorf("%w: project is archived", api.ErrConflict)
	}
	if conv.Project != identity.Name {
		return domain.Conversation{}, fmt.Errorf("%w: conversation project does not match its identity", api.ErrConflict)
	}
	current, err := e.d.Store.GetProjectIdentity(ctx, identity.Name)
	if err != nil || current.ID != identity.ID {
		return domain.Conversation{}, fmt.Errorf("%w: project is no longer active", store.ErrNotFound)
	}
	if e.Config().Projects[identity.Name] == nil {
		return domain.Conversation{}, fmt.Errorf("%w: project is no longer configured", store.ErrNotFound)
	}
	return conv, nil
}
