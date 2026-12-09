package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/bishuan/Qingjian/server/internal/auth"
	"github.com/bishuan/Qingjian/server/internal/store"
	"github.com/danielgtaylor/huma/v2"
)

// User is the public view of an account.
type User struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Role string `json:"role" enum:"admin,member"`
}

func toUser(u *store.User) User { return User{ID: u.ID, Name: u.Name, Role: u.Role} }

// CredentialsInput is the body of setup and login.
type CredentialsInput struct {
	Body struct {
		Name     string `json:"name" minLength:"1" maxLength:"32" doc:"Username"`
		Password string `json:"password" minLength:"1" maxLength:"256"`
	}
}

// SessionOutput returns the user, sets the session cookie and also returns
// the token for non-browser clients (Authorization: Bearer).
type SessionOutput struct {
	SetCookie http.Cookie `header:"Set-Cookie"`
	Body      struct {
		User  User   `json:"user"`
		Token string `json:"token" doc:"Opaque session token; browsers can ignore it and rely on the cookie"`
	}
}

// MeOutput is the signed-in user.
type MeOutput struct {
	Body struct {
		User      User `json:"user"`
		MultiUser bool `json:"multiUser"`
	}
}

// LogoutOutput clears the cookie.
type LogoutOutput struct {
	SetCookie http.Cookie `header:"Set-Cookie"`
}

func (h *handlers) cookie(token string, maxAge time.Duration) http.Cookie {
	// Secure is configurable: self-hosted instances often run on plain HTTP in a LAN.
	return http.Cookie{ //nolint:gosec // G124: Secure follows the secure_cookies setting
		Name: SessionCookie, Value: token, Path: "/", HttpOnly: true, SameSite: http.SameSiteLaxMode,
		Secure: h.d.Config.SecureCookies, MaxAge: int(maxAge.Seconds()),
	}
}

func (h *handlers) session(u *store.User, token string) *SessionOutput {
	out := &SessionOutput{SetCookie: h.cookie(token, h.d.Auth.TTL())}
	out.Body.User, out.Body.Token = toUser(u), token
	return out
}

func (h *handlers) registerAuth(a huma.API) {
	huma.Register(a, huma.Operation{OperationID: "setup", Method: http.MethodPost, Path: "/api/setup",
		Summary: "Create the first administrator", Tags: []string{"auth"},
		Description: "Only allowed while no account exists. Signs the new admin in."},
		func(ctx context.Context, in *struct {
			UserAgent string `header:"User-Agent"`
			CredentialsInput
		}) (*SessionOutput, error) {
			u, token, err := h.d.Auth.Setup(ctx, in.Body.Name, in.Body.Password, in.UserAgent)
			switch {
			case errors.Is(err, auth.ErrSetupDone):
				return nil, huma.Error409Conflict("已完成初始化，请直接登录")
			case errors.Is(err, auth.ErrWeakPassword):
				return nil, huma.Error422UnprocessableEntity("密码至少 8 位")
			case errors.Is(err, auth.ErrBadName):
				return nil, huma.Error422UnprocessableEntity("用户名需为 1–32 个字符")
			case err != nil:
				return nil, internal(h.d, err)
			}
			return h.session(u, token), nil
		})

	huma.Register(a, huma.Operation{OperationID: "login", Method: http.MethodPost, Path: "/api/auth/login",
		Summary: "Sign in", Tags: []string{"auth"}},
		func(ctx context.Context, in *struct {
			UserAgent string `header:"User-Agent"`
			CredentialsInput
		}) (*SessionOutput, error) {
			hc := ctx.Value(remoteKey{})
			remote, _ := hc.(string)
			u, token, err := h.d.Auth.Login(ctx, in.Body.Name, in.Body.Password, remote, in.UserAgent)
			switch {
			case errors.Is(err, auth.ErrInvalidLogin):
				return nil, huma.Error401Unauthorized("用户名或密码错误")
			case errors.Is(err, auth.ErrRateLimited):
				return nil, huma.Error429TooManyRequests("尝试次数过多，请 15 分钟后再试")
			case err != nil:
				return nil, internal(h.d, err)
			}
			return h.session(u, token), nil
		})

	huma.Register(a, huma.Operation{OperationID: "logout", Method: http.MethodPost, Path: "/api/auth/logout",
		Summary: "Sign out", Tags: []string{"auth"}, Security: secUser, DefaultStatus: http.StatusNoContent},
		func(ctx context.Context, in *struct {
			Cookie string `cookie:"qj_session"`
			Auth   string `header:"Authorization"`
		}) (*LogoutOutput, error) {
			token := in.Cookie
			if len(in.Auth) > 7 {
				token = in.Auth[7:]
			}
			if err := h.d.Auth.Logout(ctx, token); err != nil {
				return nil, internal(h.d, err)
			}
			return &LogoutOutput{SetCookie: h.cookie("", -time.Second)}, nil
		})

	huma.Register(a, huma.Operation{OperationID: "me", Method: http.MethodGet, Path: "/api/auth/me",
		Summary: "Current user", Tags: []string{"auth"}, Security: secUser},
		func(ctx context.Context, _ *struct{}) (*MeOutput, error) {
			out := &MeOutput{}
			out.Body.User = toUser(userFrom(ctx))
			out.Body.MultiUser = h.d.Config.MultiUser
			return out, nil
		})
}

// remoteKey carries the client IP from the HTTP layer into handlers.
type remoteKey struct{}

// RemoteAddrMiddleware stores the client IP in the request context (used for
// login rate limiting).
func RemoteAddrMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ip := r.RemoteAddr
		if i := lastColon(ip); i > 0 {
			ip = ip[:i]
		}
		next.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), remoteKey{}, ip)))
	})
}

func lastColon(s string) int {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == ':' {
			return i
		}
		if s[i] == ']' {
			return -1
		}
	}
	return -1
}
