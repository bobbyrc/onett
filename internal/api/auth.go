package api

import (
	"context"
	"crypto/subtle"
	"errors"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"

	"github.com/bobbyrc/onett/internal/auth"
	"github.com/bobbyrc/onett/internal/domain"
	"github.com/bobbyrc/onett/internal/store"
)

// Sign-in limits: a username that fails signInLimit times within signInWindow is locked until the
// window passes. See auth.Limiter.
const (
	signInLimit  = 5
	signInWindow = 15 * time.Minute
)

// Password hashing is slow on purpose (see auth.passwordIterations), so the server runs only
// hashSlotCount of them at once, and no one client address may hold more than hashSlotsPerClient
// of them (see clientLines). A request that cannot get a slot within hashWait is answered 503
// rather than queued without limit.
const (
	hashSlotCount = 4
	hashWait      = 5 * time.Second
)

// hashSlots is the semaphore for hashing. It is process-wide, which is one server for the daemon.
var hashSlots = make(chan struct{}, hashSlotCount)

// hashSlotsPerClient is how many hashing slots one client address may hold at once. Sign-in
// hashes a password even for a name that does not exist, so without this one address could keep
// every slot busy and nobody else could sign in. Loopback is exempt: behind a reverse proxy on
// this machine every caller arrives from it, and a cap there would only shrink the pool.
const hashSlotsPerClient = 2

// clientLine is the queue of one client address for hashing slots.
type clientLine struct {
	slots chan struct{}
	// users counts the requests holding or waiting for a slot; the line is dropped at zero.
	users int
}

// clientLines holds a clientLine for every address that is hashing or waiting to.
type clientLines struct {
	mu    sync.Mutex
	lines map[string]*clientLine
}

// hashLines is process-wide, like hashSlots.
var hashLines = &clientLines{lines: map[string]*clientLine{}}

// enter returns the line for key, making it if needed, and counts the caller in it.
func (c *clientLines) enter(key string) *clientLine {
	c.mu.Lock()
	defer c.mu.Unlock()
	l := c.lines[key]
	if l == nil {
		l = &clientLine{slots: make(chan struct{}, hashSlotsPerClient)}
		c.lines[key] = l
	}
	l.users++
	return l
}

// leave uncounts the caller and drops the line once nobody uses it, so the map holds only
// addresses with a request in flight.
func (c *clientLines) leave(key string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if l := c.lines[key]; l != nil {
		if l.users--; l.users == 0 {
			delete(c.lines, key)
		}
	}
}

// clientKey names the client of r for hashLines: its address, or for a public IPv6 address its
// /64, because one public IPv6 network hands a client as many addresses as it likes. Private
// and link-local IPv6 addresses are given one to a device (a VPN puts all its devices in one
// /64), so they count singly. It is empty, meaning no per-client limit, for loopback and for
// an address that does not parse.
func clientKey(r *http.Request) string {
	ap, err := netip.ParseAddrPort(r.RemoteAddr)
	if err != nil {
		return ""
	}
	a := ap.Addr().Unmap().WithZone("")
	if a.IsLoopback() {
		return ""
	}
	if a.Is6() && !a.IsPrivate() && !a.IsLinkLocalUnicast() {
		p, err := a.Prefix(64)
		if err != nil {
			return ""
		}
		return p.String()
	}
	return a.String()
}

// takeHashSlot waits up to hashWait for a place in the client's line and then a global hashing
// slot, both within the one wait. It returns the function that gives the slot back. When no
// slot frees in time it answers 503 and returns false; when the client has already gone it
// returns false without writing anything.
func takeHashSlot(w http.ResponseWriter, r *http.Request) (func(), bool) {
	timer := time.NewTimer(hashWait)
	defer timer.Stop()
	busy := func() { writeErrorMsg(w, http.StatusServiceUnavailable, "busy; try again") }

	leaveLine := func() {}
	if key := clientKey(r); key != "" {
		line := hashLines.enter(key)
		select {
		case line.slots <- struct{}{}:
			leaveLine = func() { <-line.slots; hashLines.leave(key) }
		case <-timer.C:
			hashLines.leave(key)
			busy()
			return nil, false
		case <-r.Context().Done():
			hashLines.leave(key)
			return nil, false
		}
	}
	select {
	case hashSlots <- struct{}{}:
		return func() { <-hashSlots; leaveLine() }, true
	case <-timer.C:
		leaveLine()
		busy()
		return nil, false
	case <-r.Context().Done():
		leaveLine()
		return nil, false
	}
}

// passwordLimitKey is the limiter key for guesses at a signed-in user's current password. It is
// kept apart from the sign-in key so that a changed-password guess and a sign-in guess do not
// share a count.
func passwordLimitKey(username string) string {
	return "password:" + username
}

// crossOrigin refuses browser requests that come from another site (Sec-Fetch-Site and Origin
// checks). Requests with neither header, such as the CLI's, pass.
var crossOrigin = http.NewCrossOriginProtection()

// principal is who a request is made by. A token principal is the owner's CLI (the owner token)
// or the orchestrator agent (the agent token) and has no user. A user principal is a signed-in
// person, with the session that authenticated them so that a password change can keep that
// session alive. agent is true when the request used the agent token (auth.AgentToken). token is
// true for both tokens, so everything refused to a token is refused to the agent too.
type principal struct {
	token          bool
	agent          bool
	worker         bool
	scoped         bool
	projectID      string
	conversationID string
	user           domain.User
	sessionID      string
}

type principalKey struct{}

func withPrincipal(ctx context.Context, p principal) context.Context {
	return context.WithValue(ctx, principalKey{}, p)
}

func principalFrom(ctx context.Context) (principal, bool) {
	p, ok := ctx.Value(principalKey{}).(principal)
	return p, ok
}

// errNoSession means the request carries no cookie for a live session of an existing user. It is
// the normal "not signed in" answer, not a failure of the store.
var errNoSession = errors.New("no valid session")

// principal resolves who is calling and stores it in the request context. The order is: the
// bearer token from the Authorization header, then the session cookie. A token in the URL is
// never read. A request with neither gets 401. A session cookie that no longer works is
// cleared.
func (s *server) principal(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		if token, agent, worker := s.bearer(r); token {
			if agent {
				// The mark travels with the request into the engine, which is where the
				// state-dependent refusals are decided (see auth.Refused).
				// What the owner's settings allow the agent is read on every request, so a config
				// reload applies at once.
				var allowed auth.AgentAllowances
				if cfg := s.opts.Controller.Config(); cfg != nil {
					allowed = auth.AgentAllowances{ApproveMerges: cfg.Chat.AgentMayApproveMerges, Resume: cfg.Chat.AgentMayResume}
				}
				ctx = auth.WithAgent(ctx, allowed)
			}
			next.ServeHTTP(w, r.WithContext(withPrincipal(ctx, principal{token: true, agent: agent, worker: worker})))
			return
		}
		if token := bearerValue(r); token != "" {
			if projectID, ok := auth.ParseProjectWorkerToken(token, s.workerToken); ok {
				next.ServeHTTP(w, r.WithContext(withPrincipal(ctx, principal{token: true, worker: true, scoped: true, projectID: projectID})))
				return
			}
			if projectID, conversationID, ok := auth.ParseProjectConversationToken(token, s.agentToken); ok {
				var allowed auth.AgentAllowances
				if cfg := s.opts.Controller.Config(); cfg != nil {
					allowed = auth.AgentAllowances{ApproveMerges: cfg.Chat.AgentMayApproveMerges, Resume: cfg.Chat.AgentMayResume}
				}
				ctx = auth.WithAgent(ctx, allowed)
				next.ServeHTTP(w, r.WithContext(withPrincipal(ctx, principal{
					token: true, agent: true, scoped: true,
					projectID: projectID, conversationID: conversationID,
				})))
				return
			}
		}
		user, sid, err := s.sessionUser(r)
		if err != nil {
			if !errors.Is(err, errNoSession) {
				s.fail(w, err)
				return
			}
			if _, cerr := r.Cookie(s.cookieName()); cerr == nil {
				http.SetCookie(w, s.cookie(r, "", -1))
			}
			writeErrorMsg(w, http.StatusUnauthorized, "unauthorized")
			return
		}
		// A browser can be sent here by another site with the cookie attached. Refuse those
		// state changes. Safe methods are never refused.
		if r.Method != http.MethodGet && r.Method != http.MethodHead && !sameOrigin(w, r) {
			return
		}
		next.ServeHTTP(w, r.WithContext(withPrincipal(ctx, principal{user: user, sessionID: sid})))
	})
}

func bearerValue(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > len("Bearer ") && strings.EqualFold(h[:len("Bearer ")], "Bearer ") {
		return h[len("Bearer "):]
	}
	return ""
}

// bearer reports whether the request carries a token, and whether it is the agent token or the
// worker token. An empty configured token never matches, because ConstantTimeCompare alone would
// treat two empty values as equal.
func (s *server) bearer(r *http.Request) (token, agent, worker bool) {
	tok := ""
	if h := r.Header.Get("Authorization"); len(h) > len("Bearer ") && strings.EqualFold(h[:len("Bearer ")], "Bearer ") {
		tok = h[len("Bearer "):]
	}
	if tok == "" {
		return false, false, false
	}
	if s.opts.Token != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(s.opts.Token)) == 1 {
		return true, false, false
	}
	if s.agentToken != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(s.agentToken)) == 1 {
		return true, true, false
	}
	if s.workerToken != "" && subtle.ConstantTimeCompare([]byte(tok), []byte(s.workerToken)) == 1 {
		return true, false, true
	}
	return false, false, false
}

// sessionUser resolves the session cookie on r to its user and session ID. A missing, unknown or
// expired session, or one whose user was deleted, gives errNoSession.
func (s *server) sessionUser(r *http.Request) (domain.User, string, error) {
	c, err := r.Cookie(s.cookieName())
	if err != nil {
		return domain.User{}, "", errNoSession
	}
	ctx := r.Context()
	id := auth.SessionID(c.Value)
	sess, err := s.opts.Store.GetSession(ctx, id, s.now())
	if errors.Is(err, store.ErrNotFound) {
		return domain.User{}, "", errNoSession
	}
	if err != nil {
		return domain.User{}, "", err
	}
	u, err := s.opts.Store.GetUser(ctx, sess.Username)
	if errors.Is(err, store.ErrNotFound) {
		return domain.User{}, "", errNoSession
	}
	if err != nil {
		return domain.User{}, "", err
	}
	return u, id, nil
}

// need returns middleware that lets through only the callers allowed to perform a. The token may
// do Read and Operate; a user is limited by their role (see auth.Allows). The worker token is
// refused here; only needWorker lets it through.
func (s *server) need(a auth.Action) func(http.Handler) http.Handler {
	return s.needFor(a, false)
}

// needFor is need, with workerOK saying whether the worker token may use the route. A worker
// token is allowed only a Read route that opted in, so a route added later is closed to it.
func (s *server) needFor(a auth.Action, workerOK bool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			p, ok := principalFrom(r.Context())
			if !ok {
				writeErrorMsg(w, http.StatusUnauthorized, "unauthorized")
				return
			}
			allowed := auth.TokenAllows(a)
			if p.worker {
				allowed = allowed && workerOK && a == auth.Read
			}
			if !p.token {
				allowed = auth.Allows(p.user.Role, a)
			}
			if !allowed {
				writeErrorMsg(w, http.StatusForbidden, "forbidden")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// sameOrigin answers 403 and returns false when the request came from another site.
func sameOrigin(w http.ResponseWriter, r *http.Request) bool {
	if err := crossOrigin.Check(r); err != nil {
		writeErrorMsg(w, http.StatusForbidden, "cross-origin request refused")
		return false
	}
	return true
}

// userPrincipal returns the signed-in user making the request. A token has no user, so it gets
// 403 and false.
func userPrincipal(w http.ResponseWriter, r *http.Request) (principal, bool) {
	p, ok := principalFrom(r.Context())
	if !ok || p.token {
		writeErrorMsg(w, http.StatusForbidden, "forbidden")
		return principal{}, false
	}
	return p, true
}

// refused answers 403 with the reason and reports true when the caller is the agent token and
// a is a person's decision. auth.Refused holds the list.
func refused(w http.ResponseWriter, r *http.Request, a auth.PersonAction) bool {
	if err := auth.Refused(r.Context(), a); err != nil {
		writeErrorMsg(w, http.StatusForbidden, err.Error())
		return true
	}
	return false
}

// failPerson is fail for the handlers whose controller call can refuse the agent token for a
// reason that depends on state (a paused goal, a task blocked by a denial). That refusal is
// answered 403 with its reason; every other error goes to fail.
func (s *server) failPerson(w http.ResponseWriter, err error) {
	if errors.Is(err, auth.ErrPersonOnly) {
		writeErrorMsg(w, http.StatusForbidden, err.Error())
		return
	}
	s.fail(w, err)
}

// cookieName is the name of this server's session cookie; see auth.SessionCookieName.
func (s *server) cookieName() string {
	return auth.SessionCookieName(s.opts.ListenAddr)
}

// cookie returns the session cookie with the attributes onett always uses. Secure is set when
// the public URL is https (asked afresh on each request through SecureCookiesFunc when set) or
// the request itself came over TLS. maxAge -1 clears the cookie.
func (s *server) cookie(r *http.Request, value string, maxAge int) *http.Cookie {
	secure := s.opts.SecureCookies
	if s.opts.SecureCookiesFunc != nil {
		secure = s.opts.SecureCookiesFunc()
	}
	return &http.Cookie{
		Name:     s.cookieName(),
		Value:    value,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteStrictMode,
		MaxAge:   maxAge,
		Secure:   secure || r.TLS != nil,
	}
}

// startSession stores a new session for u and sets its cookie on w.
func (s *server) startSession(w http.ResponseWriter, r *http.Request, u domain.User) error {
	value, id, err := auth.NewSessionToken()
	if err != nil {
		return err
	}
	now := s.now()
	if err := s.opts.Store.CreateSession(r.Context(), domain.Session{
		ID:        id,
		Username:  u.Username,
		CreatedAt: now,
		ExpiresAt: now.Add(auth.SessionTTL),
	}); err != nil {
		return err
	}
	http.SetCookie(w, s.cookie(r, value, int(auth.SessionTTL.Seconds())))
	return nil
}

// authState is the body of GET /auth/state.
type authState struct {
	SetupRequired bool         `json:"setup_required"`
	User          *domain.User `json:"user"`
}

// credentials is the body of POST /auth/login only.
type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

// setupRequest is the body of POST /auth/setup. Code is the setup code (auth.SetupCode), which
// `onett open` puts in the address it opens: it proves the account is being created by the
// person who runs this machine, not by any local process that asks.
type setupRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Code     string `json:"code"`
}

func (s *server) authState(w http.ResponseWriter, r *http.Request) {
	n, err := s.opts.Store.CountUsers(r.Context())
	if err != nil {
		s.fail(w, err)
		return
	}
	out := authState{SetupRequired: n == 0}
	u, _, err := s.sessionUser(r)
	switch {
	case err == nil:
		out.User = &u
	case errors.Is(err, errNoSession):
	default:
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// authSetup creates the first account, as an owner. It needs the setup code, and the store refuses
// unless no user exists.
func (s *server) authSetup(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(w, r) {
		return
	}
	var in setupRequest
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	if s.setupCode == "" || subtle.ConstantTimeCompare([]byte(in.Code), []byte(s.setupCode)) != 1 {
		writeErrorMsg(w, http.StatusForbidden, "setup needs the link from `onett open`: run it on the machine that runs onett")
		return
	}
	if err := auth.ValidateUsername(in.Username); err != nil {
		writeErrorMsg(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	if err := auth.ValidatePassword(in.Password); err != nil {
		writeErrorMsg(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	release, ok := takeHashSlot(w, r)
	if !ok {
		return
	}
	hash, err := auth.HashPassword(in.Password)
	release()
	if err != nil {
		s.fail(w, err)
		return
	}
	now := s.now()
	u, err := s.opts.Store.CreateFirstUser(r.Context(), domain.User{
		Username:     in.Username,
		Role:         domain.RoleOwner,
		PasswordHash: hash,
		CreatedAt:    now,
		UpdatedAt:    now,
	})
	if errors.Is(err, store.ErrConflict) {
		writeErrorMsg(w, http.StatusConflict, "an owner account already exists")
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	if err := s.startSession(w, r, u); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// authLogin checks a username and password and starts a session. Failures are counted per
// username; a locked username gets 429 before its password is checked.
func (s *server) authLogin(w http.ResponseWriter, r *http.Request) {
	if !sameOrigin(w, r) {
		return
	}
	var in credentials
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	ctx := r.Context()
	key := strings.ToLower(in.Username)
	if auth.ValidateUsername(key) != nil {
		// No account can have this name, so there is nothing to guess at. Answer as a wrong
		// password without counting the attempt or spending a hash.
		signInRefused(w)
		return
	}
	release, ok := takeHashSlot(w, r)
	if !ok {
		return
	}
	defer release()
	// Acquire counts this attempt before the password is checked, so parallel requests cannot
	// all pass the limit together. A successful sign-in clears the count below.
	if !s.limiter.Acquire(key) {
		writeErrorMsg(w, http.StatusTooManyRequests, "too many attempts; try again in a few minutes")
		return
	}
	u, err := s.opts.Store.GetUser(ctx, key)
	if errors.Is(err, store.ErrNotFound) {
		// Spend the same time as a real check, so the response does not reveal which names exist.
		auth.BurnPasswordCheck(in.Password)
		signInRefused(w)
		return
	}
	if err != nil {
		s.fail(w, err)
		return
	}
	if !auth.CheckPassword(u.PasswordHash, in.Password) {
		signInRefused(w)
		return
	}
	s.limiter.Reset(key)
	if err := s.opts.Store.DeleteExpiredSessions(ctx, s.now()); err != nil {
		s.log.Warn("api: delete expired sessions", "err", err)
	}
	if err := s.startSession(w, r, u); err != nil {
		s.fail(w, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

// signInRefused answers 401. The message is the same whether the username or the password was
// wrong. The attempt was already counted by the limiter when it was acquired.
func signInRefused(w http.ResponseWriter) {
	writeErrorMsg(w, http.StatusUnauthorized, "wrong username or password")
}

// authLogout ends the current session and clears its cookie.
func (s *server) authLogout(w http.ResponseWriter, r *http.Request) {
	p, ok := userPrincipal(w, r)
	if !ok {
		return
	}
	if err := s.opts.Store.DeleteSession(r.Context(), p.sessionID); err != nil {
		s.fail(w, err)
		return
	}
	http.SetCookie(w, s.cookie(r, "", -1))
	w.WriteHeader(http.StatusNoContent)
}

// changePassword sets a new password for the signed-in user. Their other sessions end; this one
// stays signed in.
func (s *server) changePassword(w http.ResponseWriter, r *http.Request) {
	p, ok := userPrincipal(w, r)
	if !ok {
		return
	}
	var in struct {
		Current string `json:"current"`
		New     string `json:"new"`
	}
	if err := readJSON(w, r, &in); err != nil {
		s.fail(w, err)
		return
	}
	// Guesses at the current password are limited like sign-in guesses: a session that is
	// stolen cannot be used to try passwords without end. The attempt is counted before the check.
	release, ok := takeHashSlot(w, r)
	if !ok {
		return
	}
	defer release()
	key := passwordLimitKey(p.user.Username)
	if !s.limiter.Acquire(key) {
		writeErrorMsg(w, http.StatusTooManyRequests, "too many attempts; try again in a few minutes")
		return
	}
	if !auth.CheckPassword(p.user.PasswordHash, in.Current) {
		// 403, not 401: the web client treats 401 as a lost session and signs the person out.
		writeErrorMsg(w, http.StatusForbidden, "the current password is wrong")
		return
	}
	s.limiter.Reset(key)
	if err := auth.ValidatePassword(in.New); err != nil {
		writeErrorMsg(w, http.StatusUnprocessableEntity, err.Error())
		return
	}
	hash, err := auth.HashPassword(in.New)
	if err != nil {
		s.fail(w, err)
		return
	}
	if err := s.opts.Store.SetUserPassword(r.Context(), p.user.Username, hash, p.sessionID); err != nil {
		s.fail(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
