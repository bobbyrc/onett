package config

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestFactoryLoopEditsRefuseSharedAncestorYAML(t *testing.T) {
	for _, text := range []string{
		"loops: &shared_loops\n  issue_intake:\n    every: 12m\nprojects:\n  example:\n    loops: *shared_loops\n",
		"shared: &shared\n  issue_intake:\n    every: 12m\nloops: *shared\n",
	} {
		err := ValidateIndependentFactoryLoopChanges([]byte(text), []Change{{
			Op: "set", Path: []string{"loops", "issue_intake", "every"}, Value: "10m",
		}})
		require.ErrorContains(t, err, "cannot edit this factory loop independently")
	}
}

func TestProjectLoopEditsRefuseNestedMergeSources(t *testing.T) {
	text := []byte("projects:\n  alpha:\n    loops:\n      issue_intake:\n        <<:\n          <<: {enabled: false, label: shared}\n          every: 12m\n")
	err := ValidateIndependentProjectLoopChanges(text, []Change{{
		Op: "set", Path: []string{"projects", "alpha", "loops", "issue_intake", "every"}, Value: "10m",
	}})
	require.ErrorContains(t, err, "cannot edit this loop independently")
}
