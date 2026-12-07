package config

import (
	"sort"
	"testing"

	"github.com/stretchr/testify/assert"
)

// Every setting whose value must be the name of another entry carries a ref, so the Config page
// can offer a dropdown. A new setting of that kind must be added here with its tag.
func TestSchemaRefs(t *testing.T) {
	got := map[string]string{}
	for _, r := range schemaRows() {
		if r.Ref != "" {
			got[r.Path] = r.Ref
		}
	}
	assert.Equal(t, map[string]string{
		"agents.*.harness":            "harnesses",
		"projects.*.agents.*.harness": "harnesses",
		"routing.*":                   "agents",
		"projects.*.routing.*":        "agents",
		"projects.*.policy":           "policies",
		"self_project":                "projects",
	}, got)
}

func TestSetRefRejectsUnknownTarget(t *testing.T) {
	n := SchemaNode{Type: "string"}
	assert.Panics(t, func() { schemaBuilder{}.setRef(&n, "X.Y", "loops") })
	var paths []string
	for p := range refTargets {
		paths = append(paths, p)
	}
	sort.Strings(paths)
	assert.Equal(t, []string{"agents", "harnesses", "policies", "projects"}, paths)
}
