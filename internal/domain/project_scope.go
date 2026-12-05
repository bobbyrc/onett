package domain

// ProjectIdentity is the database identity and lifecycle record for a configured project.
// Name, Repo and Path mirror editable config fields; ID survives only an explicit rename.
type ProjectIdentity struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Repo     string `json:"repo,omitempty"`
	Path     string `json:"path,omitempty"`
	Archived bool   `json:"archived"`
}
