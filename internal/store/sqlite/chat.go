package sqlite

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

var conversations = entity[domain.Conversation]{
	name:  "conversation",
	table: "conversations",
	id:    func(c *domain.Conversation) *string { return &c.ID },
	stamp: func(c *domain.Conversation, now time.Time) { c.UpdatedAt = now },
	cols: func(c domain.Conversation) []col {
		return []col{
			{"id", c.ID},
			{"task_id", c.TaskID},
			{"updated_at", nanos(c.UpdatedAt)},
		}
	},
}

var chatMessages = entity[domain.ChatMessage]{
	name:  "chat message",
	table: "chat_messages",
	id:    func(m *domain.ChatMessage) *string { return &m.ID },
	cols: func(m domain.ChatMessage) []col {
		return []col{
			{"id", m.ID},
			{"conversation_id", m.ConversationID},
			{"created_at", nanos(m.CreatedAt)},
		}
	},
}

// CreateConversation stores c, assigning ID and timestamps when empty.
func (s *Store) CreateConversation(ctx context.Context, c domain.Conversation) (domain.Conversation, error) {
	if c.ID == "" {
		c.ID = newID()
	}
	now := nowUTC()
	if c.CreatedAt.IsZero() {
		c.CreatedAt = now
	}
	if c.UpdatedAt.IsZero() {
		c.UpdatedAt = now
	}
	if err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		if c.ProjectID != "" {
			var err error
			c.ProjectID, err = resolveProjectID(ctx, tx, c.Project, c.ProjectID)
			if err != nil {
				return err
			}
		}
		return conversations.insert(ctx, tx, c)
	}); err != nil {
		return domain.Conversation{}, fmt.Errorf("create conversation: %w", err)
	}
	return c, nil
}

// GetConversation returns the conversation with id, or ErrNotFound.
func (s *Store) GetConversation(ctx context.Context, id string) (domain.Conversation, error) {
	return conversations.get(ctx, s.db, id)
}

// ListConversations returns orchestrator conversations most recently updated first.
func (s *Store) ListConversations(ctx context.Context, limit int) ([]domain.Conversation, error) {
	out, err := queryDocs[domain.Conversation](ctx, s.db,
		"SELECT data FROM conversations WHERE task_id = '' ORDER BY updated_at DESC, id DESC LIMIT ?",
		limitOr(limit, 200))
	if err != nil {
		return nil, fmt.Errorf("list conversations: %w", err)
	}
	return out, nil
}

// ListTaskConversations returns task agent conversations most recently updated first.
func (s *Store) ListTaskConversations(ctx context.Context, limit int) ([]domain.Conversation, error) {
	out, err := queryDocs[domain.Conversation](ctx, s.db,
		"SELECT data FROM conversations WHERE task_id != '' ORDER BY updated_at DESC, id DESC LIMIT ?",
		limitOr(limit, 200))
	if err != nil {
		return nil, fmt.Errorf("list task conversations: %w", err)
	}
	return out, nil
}

// GetConversationByTask returns the conversation of the task agent for taskID, or ErrNotFound.
// An empty taskID never matches: that is the orchestrator's conversation, not a task's.
func (s *Store) GetConversationByTask(ctx context.Context, taskID string) (domain.Conversation, error) {
	if taskID == "" {
		return domain.Conversation{}, fmt.Errorf("conversation for task \"\": %w", store.ErrNotFound)
	}
	return queryOne[domain.Conversation](ctx, s.db, "conversation for task "+taskID,
		"SELECT data FROM conversations WHERE task_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1",
		taskID)
}

// UpdateConversation applies fn to the conversation with id in one transaction.
func (s *Store) UpdateConversation(ctx context.Context, id string, fn func(*domain.Conversation) error) (domain.Conversation, error) {
	return conversations.update(ctx, s.db, id, fn)
}

// AppendChatMessage stores m, assigning ID and CreatedAt when empty.
func (s *Store) AppendChatMessage(ctx context.Context, m domain.ChatMessage) (domain.ChatMessage, error) {
	if m.ID == "" {
		m.ID = newID()
	}
	if m.CreatedAt.IsZero() {
		m.CreatedAt = nowUTC()
	}
	// The row holds only the message; its attachments are links, so they can disappear on their
	// own when retention deletes a file.
	stored := m
	stored.Attachments = nil
	ids := make([]string, len(m.Attachments))
	for i, a := range m.Attachments {
		ids[i] = a.ID
	}
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		conv, err := queryOne[domain.Conversation](ctx, tx, "conversation for message", `SELECT data FROM conversations WHERE id = ?`, m.ConversationID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return err
		}
		if err == nil && m.Role == "user" && conv.ProjectID != "" {
			if _, err := resolveProjectID(ctx, tx, conv.Project, conv.ProjectID); err != nil {
				return fmt.Errorf("project chat is no longer writable: %w", err)
			}
		}
		if err := chatMessages.insert(ctx, tx, stored); err != nil {
			return err
		}
		return linkAttachments(ctx, tx, m.ID, m.ConversationID, ids)
	})
	if err != nil {
		return domain.ChatMessage{}, fmt.Errorf("append chat message: %w", err)
	}
	if len(ids) > 0 {
		one := []domain.ChatMessage{stored}
		if err := hydrateAttachments(ctx, s.db, one, "l.message_id = ?", m.ID); err != nil {
			return domain.ChatMessage{}, err
		}
		return one[0], nil
	}
	return stored, nil
}

// ListChatMessages returns a conversation's messages in ascending order.
func (s *Store) ListChatMessages(ctx context.Context, conversationID string) ([]domain.ChatMessage, error) {
	out, err := queryDocs[domain.ChatMessage](ctx, s.db,
		`SELECT data FROM chat_messages WHERE conversation_id = ? ORDER BY created_at ASC, id ASC`,
		conversationID)
	if err != nil {
		return nil, fmt.Errorf("list chat messages %s: %w", conversationID, err)
	}
	err = hydrateAttachments(ctx, s.db, out,
		"l.message_id IN (SELECT id FROM chat_messages WHERE conversation_id = ?)", conversationID)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// UpdateChatMessage applies fn to the message with id in one transaction.
func (s *Store) UpdateChatMessage(ctx context.Context, id string, fn func(*domain.ChatMessage) error) (domain.ChatMessage, error) {
	m, err := chatMessages.update(ctx, s.db, id, fn)
	if err != nil {
		return m, err
	}
	one := []domain.ChatMessage{m}
	if err := hydrateAttachments(ctx, s.db, one, "l.message_id = ?", id); err != nil {
		return domain.ChatMessage{}, err
	}
	return one[0], nil
}

// DeleteChatMessage removes the message with id, or returns ErrNotFound.
func (s *Store) DeleteChatMessage(ctx context.Context, id string) error {
	if _, err := s.db.ExecContext(ctx, `DELETE FROM chat_message_attachments WHERE message_id = ?`, id); err != nil {
		return fmt.Errorf("delete chat message %s: %w", id, err)
	}
	res, err := s.db.ExecContext(ctx, `DELETE FROM chat_messages WHERE id = ?`, id)
	if err != nil {
		return fmt.Errorf("delete chat message %s: %w", id, err)
	}
	n, err := res.RowsAffected()
	if err != nil {
		return fmt.Errorf("delete chat message %s: %w", id, err)
	}
	if n == 0 {
		return fmt.Errorf("chat message %s: %w", id, store.ErrNotFound)
	}
	return nil
}

// DeleteChatMessageIf deletes the message with id only when check, run on the stored row inside
// the same transaction, returns nil. It returns the deleted message, check's error, or
// ErrNotFound. The check and the delete cannot be separated by another writer.
func (s *Store) DeleteChatMessageIf(ctx context.Context, id string, check func(domain.ChatMessage) error) (domain.ChatMessage, error) {
	var out domain.ChatMessage
	err := withTx(ctx, s.db, func(tx *sql.Tx) error {
		m, err := chatMessages.get(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := check(m); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM chat_messages WHERE id = ?`, id); err != nil {
			return fmt.Errorf("delete chat message %s: %w", id, err)
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM chat_message_attachments WHERE message_id = ?`, id); err != nil {
			return fmt.Errorf("delete chat message %s: %w", id, err)
		}
		out = m
		return nil
	})
	if err != nil {
		return domain.ChatMessage{}, err
	}
	return out, nil
}

// ConversationSummaries returns the newest run-bearing message's run and the queued-message
// count for each of ids, in three queries however many ids there are.
func (s *Store) ConversationSummaries(ctx context.Context, ids []string) (map[string]store.ConversationSummary, error) {
	out := map[string]store.ConversationSummary{}
	if len(ids) == 0 {
		return out, nil
	}
	in := placeholders(len(ids))
	args := toAny(ids)

	type pair struct {
		conv string
		n    int
		run  string
	}
	scan := func(r rowScanner) (pair, error) {
		var p pair
		return p, r.Scan(&p.conv, &p.n, &p.run)
	}
	queued, err := queryRows(ctx, s.db, scan,
		`SELECT conversation_id, COUNT(*), '' FROM chat_messages
		 WHERE conversation_id IN (`+in+`) AND json_extract(data, '$.queued') = 1
		 GROUP BY conversation_id`, args...)
	if err != nil {
		return nil, fmt.Errorf("count queued messages: %w", err)
	}
	for _, p := range queued {
		sum := out[p.conv]
		sum.Queued = p.n
		out[p.conv] = sum
	}

	last, err := queryRows(ctx, s.db, scan,
		`SELECT conversation_id, 0, run_id FROM (
		   SELECT conversation_id, json_extract(data, '$.run_id') AS run_id,
		     ROW_NUMBER() OVER (PARTITION BY conversation_id ORDER BY created_at DESC, id DESC) AS rn
		   FROM chat_messages
		   WHERE conversation_id IN (`+in+`) AND COALESCE(json_extract(data, '$.run_id'), '') != ''
		 ) WHERE rn = 1`, args...)
	if err != nil {
		return nil, fmt.Errorf("find last runs: %w", err)
	}
	if len(last) == 0 {
		return out, nil
	}
	runIDs := make([]string, len(last))
	for i, p := range last {
		runIDs[i] = p.run
	}
	found, err := queryDocs[domain.Run](ctx, s.db,
		"SELECT data FROM runs WHERE id IN ("+placeholders(len(runIDs))+")", toAny(runIDs)...)
	if err != nil {
		return nil, fmt.Errorf("load last runs: %w", err)
	}
	byID := make(map[string]domain.Run, len(found))
	for _, r := range found {
		byID[r.ID] = r
	}
	for _, p := range last {
		if r, ok := byID[p.run]; ok {
			sum := out[p.conv]
			sum.LastRun = &r
			out[p.conv] = sum
		}
	}
	return out, nil
}
