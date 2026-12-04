package config

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func schemaField(t *testing.T, fields []SchemaNode, key string) SchemaNode {
	t.Helper()
	for _, f := range fields {
		if f.Key == key {
			return f
		}
	}
	require.Failf(t, "missing field", "no field %q", key)
	return SchemaNode{}
}

func TestSchemaRootHasTopLevelSections(t *testing.T) {
	root := Schema()
	assert.Equal(t, "section", root.Type)
	assert.Equal(t, "", root.Key)
	for _, key := range []string{"server", "limits", "projects"} {
		schemaField(t, root.Fields, key)
	}
}

func TestSchemaProjectsIsMapOfSectionWithRepo(t *testing.T) {
	projects := schemaField(t, Schema().Fields, "projects")
	assert.Equal(t, "map", projects.Type)
	require.NotNil(t, projects.Item)
	assert.Equal(t, "section", projects.Item.Type)
	assert.Equal(t, "string", schemaField(t, projects.Item.Fields, "repo").Type)
}

func TestSchemaDurationHelpMentionsDefault(t *testing.T) {
	limits := schemaField(t, Schema().Fields, "limits")
	stall := schemaField(t, limits.Fields, "stall_timeout")
	assert.Equal(t, "duration", stall.Type)
	assert.Contains(t, stall.Help, "15m")
}

func TestSchemaHelpIsOneParagraph(t *testing.T) {
	limits := schemaField(t, Schema().Fields, "limits")
	daily := schemaField(t, limits.Fields, "daily_budget_usd")
	assert.Equal(t, "float", daily.Type)
	assert.NotContains(t, daily.Help, "\n")
	assert.Contains(t, daily.Help, "Chat with the chief of staff can still start")
	assert.Contains(t, daily.Help, "its metered cost counts toward the amount that pauses new automatic work")
}

func TestSchemaHasNoInternalFieldsAndValidTypes(t *testing.T) {
	valid := map[string]bool{"section": true, "map": true, "list": true, "string": true, "int": true, "float": true, "bool": true, "duration": true, "any": true, "variant": true}
	var walk func(n SchemaNode, where string)
	walk = func(n SchemaNode, where string) {
		assert.True(t, valid[n.Type], "%s: type %q", where, n.Type)
		assert.NotEqual(t, "-", n.Key, "%s", where)
		for _, f := range n.Fields {
			walk(f, where+"."+f.Key)
		}
		if n.Item != nil {
			walk(*n.Item, where+"[]")
		}
		for name, v := range n.Variants {
			walk(v, where+"["+name+"]")
		}
	}
	walk(Schema(), "root")

	// Config.Path is yaml "-" and must not appear at the root. Project.Path (yaml "path") is a real setting.
	for _, f := range Schema().Fields {
		assert.NotEqual(t, "path", f.Key)
	}
	projects := schemaField(t, Schema().Fields, "projects")
	schemaField(t, projects.Item.Fields, "path")
}

func TestSchemaHelpComesFromConfigComments(t *testing.T) {
	server := schemaField(t, Schema().Fields, "server")
	hosts := schemaField(t, server.Fields, "allowed_hosts")
	assert.True(t, strings.Contains(hosts.Help, "DNS-rebinding guard"), hosts.Help)
}

func TestSchemaHelpStartsWithYAMLKeyNotGoField(t *testing.T) {
	server := schemaField(t, Schema().Fields, "server")
	hosts := schemaField(t, server.Fields, "allowed_hosts")
	assert.True(t, strings.HasPrefix(hosts.Help, "Allowed hosts are extra Host header values"), hosts.Help)
	assert.NotContains(t, hosts.Help, "AllowedHosts")
}

func TestSchemaHelpNamesKeyWithUnderscoresAsSpaces(t *testing.T) {
	limits := schemaField(t, Schema().Fields, "limits")
	daily := schemaField(t, limits.Fields, "daily_budget_usd")
	assert.True(t, strings.HasPrefix(daily.Help, "Once today's metered agent cost"), daily.Help)
	assert.NotContains(t, daily.Help, "DailyBudgetUSD")
}

func TestSchemaHelpUsesOwnerLanguage(t *testing.T) {
	// These are Go field or helper names, not terms people need to configure onett.
	implementationNames := []string{
		"RunShimOn", "IsolateOn", "DailyBudgetUSD", "MaxLines", "MaxFiles", "CIGrace",
		"RequireChecks", "PermissionMode", "CachedInputPerMTok", "Billing", "Effort",
	}
	var walk func(SchemaNode)
	walk = func(n SchemaNode) {
		assert.NotContains(t, strings.ToLower(n.Help), "read it with")
		for _, name := range implementationNames {
			assert.NotContains(t, n.Help, name, "help for %q: %s", n.Key, n.Help)
		}
		for _, field := range n.Fields {
			walk(field)
		}
		if n.Item != nil {
			walk(*n.Item)
		}
		for _, variant := range n.Variants {
			walk(variant)
		}
	}
	walk(Schema())

	// Examples and identifiers that are useful in the file remain valid help.
	assert.Contains(t, schemaAt(t, "policies", "*", "rules", "*", "paths").Help, "deploy/**")
	assert.Contains(t, schemaAt(t, "policies", "*", "rules", "*", "paths").Help, "*.sql")
	assert.Contains(t, schemaAt(t, "notify", "*", "options").Variants["exec"].Fields[0].Help, "ONETT_NOTIFY_TITLE")
}

func TestPolicyHelpDescribesEffectiveRulesAndChecks(t *testing.T) {
	assert.Contains(t, schemaAt(t, "policies", "*", "rules").Help, "removes all built-in")
	assert.Contains(t, schemaAt(t, "policies", "*", "rules").Help, "Extra rules still apply")
	assert.Contains(t, schemaAt(t, "policies", "*", "rules").Help, "path rules they contain")
	assert.Contains(t, schemaAt(t, "policies", "*", "require_checks").Help, "risk levels whose merge rules require CI")
	assert.Contains(t, schemaAt(t, "loops", "self_update", "enabled").Help, "command is configured or inferred")
	assert.Contains(t, schemaAt(t, "loops", "self_update", "enabled").Help, "Set this to false")
}

func TestSchemaHelpShowsOnlyTheFirstCommentParagraph(t *testing.T) {
	assert.NotContains(t, schemaAt(t, "limits", "run_shim").Help, "run-shim")
	assert.NotContains(t, schemaAt(t, "harnesses", "*", "isolate").Help, "IsolateOn")
	assert.NotContains(t, schemaAt(t, "policies", "*", "extra_rules").Help, "Implementation:")
}
