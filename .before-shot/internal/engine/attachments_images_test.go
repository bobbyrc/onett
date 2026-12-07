package engine

import (
	"context"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/attach"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/harness"
	hfake "github.com/bobbyrc/onett/internal/harness/fake"
	"github.com/bobbyrc/onett/internal/workspace"
)

// pngBytes is the PNG signature plus padding: enough for the MIME sniffer.
const pngBytes = "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"

func TestSendChatWithPassesImageAttachmentsAsSpecImages(t *testing.T) {
	ctx := context.Background()
	var mu sync.Mutex
	var spec harness.Spec
	var started bool
	h := hfake.NewSteerable(func(ctx context.Context, sp harness.Spec, _ <-chan string, _ func(harness.Event)) (harness.Result, error) {
		mu.Lock()
		spec, started = sp, true
		mu.Unlock()
		return harness.Result{SessionID: "s", FinalText: "ok"}, nil
	})
	r, e, convID := cqRig(t, h)
	e.d.Attachments = attach.New(r.st, t.TempDir(), func() int64 { return 1 << 20 })
	img, err := e.d.Attachments.Save(ctx, convID, "shot.png", strings.NewReader(pngBytes))
	require.NoError(t, err)
	txt, err := e.d.Attachments.Save(ctx, convID, "notes.txt", strings.NewReader("hello"))
	require.NoError(t, err)
	gotImg, err := e.d.Attachments.Get(ctx, img.ID)
	require.NoError(t, err)

	_, err = e.SendChatWith(ctx, convID, "look", []string{img.ID, txt.ID})
	require.NoError(t, err)
	require.Eventually(t, func() bool { mu.Lock(); defer mu.Unlock(); return started }, 5e9, 10e6)
	mu.Lock()
	defer mu.Unlock()
	assert.Equal(t, []string{gotImg.Path}, spec.Images, "only the image, not the text file")
	assert.NotContains(t, spec.Prompt, "Read tool")
}

func TestPlacedImagesKeepsOnlyLiveImages(t *testing.T) {
	placed := []workspace.Placed{
		{Attachment: domain.Attachment{Name: "a.png", MIME: "image/png"}, Abs: "/wt/a.png"},
		{Attachment: domain.Attachment{Name: "b.jpg", MIME: "image/jpeg"}, Abs: "/wt/b.jpg"},
		{Attachment: domain.Attachment{Name: "c.pdf", MIME: "application/pdf"}, Abs: "/wt/c.pdf"},
		{Attachment: domain.Attachment{Name: "d.heic", MIME: "image/heic"}, Abs: "/wt/d.heic"},
		{Attachment: domain.Attachment{Name: "e.png", MIME: "image/png", Expired: true}},
	}
	assert.Equal(t, []string{"/wt/a.png", "/wt/b.jpg"}, placedImages(placed))
	assert.Empty(t, placedImages(nil))
}

func TestAttachmentImagesSkipsNonImagesAndPathless(t *testing.T) {
	atts := []domain.Attachment{
		{MIME: "image/webp", Path: "/d/a.webp"},
		{MIME: "image/png"},
		{MIME: "application/pdf", Path: "/d/b.pdf"},
	}
	assert.Equal(t, []string{"/d/a.webp"}, attachmentImages(atts))
	assert.Equal(t, []string{"/d/a.webp"}, chatImages([]domain.ChatMessage{{Attachments: atts}}))
}
