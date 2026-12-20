package fake

import (
	"context"
	"errors"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/scm"
)

func TestSetChecksIsReturnedByGetPRAsACopy(t *testing.T) {
	f := New()
	pr, err := f.OpenPR(context.Background(), scm.PRSpec{Head: "onett/x"})
	require.NoError(t, err)
	f.SetChecks(pr.Number, scm.Check{Name: "lint", Status: scm.CheckPassed})

	got, err := f.GetPR(context.Background(), pr.Number)
	require.NoError(t, err)
	assert.Equal(t, []scm.Check{{Name: "lint", Status: scm.CheckPassed}}, got.Checks)

	got.Checks[0].Status = scm.CheckFailed
	again, err := f.GetPR(context.Background(), pr.Number)
	require.NoError(t, err)
	assert.Equal(t, scm.CheckPassed, again.Checks[0].Status)
}

func TestFakeChecksAreNilUntilSet(t *testing.T) {
	f := New()
	pr, err := f.OpenPR(context.Background(), scm.PRSpec{Head: "onett/x"})
	require.NoError(t, err)
	got, err := f.GetPR(context.Background(), pr.Number)
	require.NoError(t, err)
	assert.Nil(t, got.Checks)
}

func TestGetErrFailsGetPR(t *testing.T) {
	f := New()
	pr, err := f.OpenPR(context.Background(), scm.PRSpec{Head: "onett/x"})
	require.NoError(t, err)

	boom := errors.New("boom")
	f.GetErr = boom
	_, err = f.GetPR(context.Background(), pr.Number)
	assert.ErrorIs(t, err, boom)

	f.GetErr = nil
	_, err = f.GetPR(context.Background(), pr.Number)
	assert.NoError(t, err)
}
