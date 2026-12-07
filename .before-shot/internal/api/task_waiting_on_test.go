package api

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/bobbyrc/onett/internal/client"
)

func TestCreateTaskPassesWaitingOn(t *testing.T) {
	x := newHarness(t)
	rec := x.call(t, http.MethodPost, "/api/v1/tasks",
		`{"project":"onett","title":"t","waiting_on":["a","b"]}`)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	assert.Equal(t, []string{"a", "b"}, x.ctl.created.WaitingOn)
}

func TestCreateTaskBadWaitingOnIs400(t *testing.T) {
	x := newHarness(t)
	x.ctl.errs["CreateTask"] = invalidf("waiting_on: unknown task %q", "nope")
	rec := x.call(t, http.MethodPost, "/api/v1/tasks", `{"project":"onett","title":"t","waiting_on":["nope"]}`)
	assert.Equal(t, http.StatusBadRequest, rec.Code)
}

// Every field the client sends on POST /tasks must be accepted by the server, which rejects
// unknown fields. This is what let waiting_on slip through.
func TestClientNewTaskFieldsAreAcceptedByAPI(t *testing.T) {
	var fields []string
	typ := reflect.TypeOf(client.NewTask{})
	obj := map[string]any{}
	for i := 0; i < typ.NumField(); i++ {
		name, _, _ := strings.Cut(typ.Field(i).Tag.Get("json"), ",")
		fields = append(fields, name)
		obj[name] = reflect.Zero(typ.Field(i).Type).Interface()
	}
	obj["waiting_on"] = []string{"x"}
	obj["attachments"] = []string{}
	body, err := json.Marshal(obj)
	require.NoError(t, err)
	x := newHarness(t)
	rec := x.call(t, http.MethodPost, "/api/v1/tasks", string(body))
	assert.Equal(t, http.StatusCreated, rec.Code, "fields %v: %s", fields, rec.Body.String())
}
