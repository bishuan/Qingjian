package local

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"
	"time"
)

// Ubuntu 23.10+ (and so 24.04 LTS) set kernel.apparmor_restrict_unprivileged_userns=1:
// an unconfined program may create a user namespace but gets no capabilities
// in it. WebKitGTK starts its web and network processes inside bubblewrap,
// which needs one, so on a stock Ubuntu desktop the web process cannot start
// ("bwrap: setting up uid map: Permission denied") and the app dies with
// SIGTRAP. Ubuntu's own fix for such programs (Chrome, Epiphany, …) is an
// AppArmor profile that is unconfined except that it may create user
// namespaces; install.sh installs one for this binary, and the app checks at
// start-up so that a missing profile is a readable error instead of a crash.

// AppArmorProfileName and AppArmorProfileFile are the profile install.sh
// writes (keep the two in step).
const (
	AppArmorProfileName = "qingjian-desktop"
	AppArmorProfileFile = "/etc/apparmor.d/qingjian-desktop"
)

// restrictSysctl is 1 when AppArmor restricts unprivileged user namespaces.
const restrictSysctl = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns"

// AppArmorProfile returns the profile that lets the program at exe (an
// absolute path with symlinks resolved, as AppArmor matches it) create user
// namespaces. bwrap and the WebKit processes it starts inherit the profile.
func AppArmorProfile(exe string) (string, error) {
	if !strings.HasPrefix(exe, "/") {
		return "", fmt.Errorf("apparmor profile: %q is not an absolute path", exe)
	}
	if strings.ContainsAny(exe, "\"*?[]{}^\\\x00\n") {
		return "", fmt.Errorf("apparmor profile: the path %q contains AppArmor pattern characters; move qingjian-desktop to a plain path", exe)
	}
	return fmt.Sprintf(`# 青简 Qingjian desktop: let WebKitGTK's sandbox (bubblewrap) create user
# namespaces on systems where AppArmor restricts them (Ubuntu 23.10+).
# Unconfined otherwise, like Ubuntu's profiles for Chrome and Epiphany.
# Written by install.sh / qingjian-desktop --apparmor-profile.
abi <abi/4.0>,
include <tunables/global>

profile %s "%s" flags=(unconfined) {
  userns,

  include if exists <local/%s>
}
`, AppArmorProfileName, exe, AppArmorProfileName), nil
}

// SandboxProbe is what CheckWebKitSandbox reads; tests replace it.
type SandboxProbe struct {
	ReadFile func(string) ([]byte, error)
	LookPath func(string) (string, error)
	// Run runs a command and returns its combined output.
	Run    func(name string, args ...string) ([]byte, error)
	Getenv func(string) string
}

// SystemSandboxProbe reads the running system.
func SystemSandboxProbe() SandboxProbe {
	return SandboxProbe{
		ReadFile: os.ReadFile,
		LookPath: exec.LookPath,
		Run: func(name string, args ...string) ([]byte, error) {
			ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
			defer cancel()
			return exec.CommandContext(ctx, name, args...).CombinedOutput() //nolint:gosec // bwrap from PATH, fixed arguments
		},
		Getenv: os.Getenv,
	}
}

// SandboxError says WebKit's sandbox cannot start here, and how to fix it.
type SandboxError struct {
	Exe    string // this program, symlinks resolved
	Label  string // its AppArmor label ("unconfined" without a profile)
	Detail string // what bwrap said
}

func (e *SandboxError) Error() string {
	var b strings.Builder
	b.WriteString("青简无法打开窗口：本机的 AppArmor 限制了非特权用户命名空间（kernel.apparmor_restrict_unprivileged_userns=1，Ubuntu 23.10+ 的默认设置），WebKitGTK 的网页沙箱（bubblewrap）无法启动。\n")
	b.WriteString("Qingjian cannot open its window: AppArmor restricts unprivileged user namespaces here (the Ubuntu 23.10+ default), so WebKitGTK's web sandbox (bubblewrap) cannot start.\n\n")
	b.WriteString("修复（只需一次）/ Fix (once): run ./install.sh from the download, or:\n\n")
	exe := shellQuote(e.Exe)
	fmt.Fprintf(&b, "  %s --apparmor-profile | sudo tee %s >/dev/null\n", exe, AppArmorProfileFile)
	fmt.Fprintf(&b, "  sudo apparmor_parser -r %s\n\n", AppArmorProfileFile)
	b.WriteString("这只允许青简（及它启动的沙箱进程）创建用户命名空间，与 Ubuntu 为 Chrome、Epiphany 提供的配置相同；不需要关闭 WebKit 沙箱或修改 sysctl。\n")
	b.WriteString("It allows only this program (and the sandbox it starts) to create user namespaces, as Ubuntu's profiles for Chrome and Epiphany do; no need to turn off WebKit's sandbox or change sysctl.\n")
	if e.Label != "" && e.Label != "unconfined" {
		fmt.Fprintf(&b, "\n(AppArmor label: %s — a profile is attached but does not allow userns; if you moved the program, run install.sh again.)\n", e.Label)
	}
	if e.Detail != "" {
		fmt.Fprintf(&b, "\n(%s)\n", e.Detail)
	}
	return b.String()
}

// CheckWebKitSandbox reports a *SandboxError when WebKitGTK's bubblewrap
// sandbox is bound to fail: AppArmor restricts user namespaces and bwrap,
// started the way WebKit starts it (as a child of this process, so under the
// same AppArmor profile), cannot set one up. Anything it cannot decide (no
// bwrap, no AppArmor, the sandbox turned off by the user) passes.
func CheckWebKitSandbox(p SandboxProbe, exe string) error {
	if p.Getenv("WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS") != "" {
		return nil
	}
	v, err := p.ReadFile(restrictSysctl)
	if err != nil || strings.TrimSpace(string(v)) != "1" {
		return nil
	}
	bwrap, err := p.LookPath("bwrap")
	if err != nil {
		return nil
	}
	tru, err := p.LookPath("true")
	if err != nil {
		tru = "/bin/true"
	}
	// Not setuid (as on Ubuntu), bwrap always creates a user namespace.
	out, err := p.Run(bwrap, "--ro-bind", "/", "/", tru)
	if err == nil {
		return nil
	}
	var exitErr *exec.ExitError
	if !errors.As(err, &exitErr) && !bytes.Contains(out, []byte("bwrap")) {
		return nil // could not even run bwrap: not ours to judge
	}
	detail := strings.TrimSpace(string(out))
	if detail == "" {
		detail = "bwrap: " + err.Error()
	}
	return &SandboxError{Exe: exe, Label: apparmorLabel(p), Detail: detail}
}

func apparmorLabel(p SandboxProbe) string {
	for _, f := range []string{"/proc/self/attr/apparmor/current", "/proc/self/attr/current"} {
		if b, err := p.ReadFile(f); err == nil {
			if s := strings.TrimSpace(strings.TrimRight(string(b), "\x00\n")); s != "" {
				return s
			}
		}
	}
	return ""
}

func shellQuote(s string) string {
	if s != "" && strings.Trim(s, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/._-+") == "" {
		return s
	}
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// ShowSandboxError prints the error and, on a desktop, shows it in a dialog
// (zenity or kdialog, whichever exists): started from the menu, nobody sees
// the terminal. QINGJIAN_NO_DIALOG=1 skips the dialog (tests).
func ShowSandboxError(e *SandboxError) {
	fmt.Fprint(os.Stderr, "qingjian-desktop: ", e.Error())
	if os.Getenv("QINGJIAN_NO_DIALOG") != "" || (os.Getenv("DISPLAY") == "" && os.Getenv("WAYLAND_DISPLAY") == "") {
		return
	}
	msg := e.Error()
	if z, err := exec.LookPath("zenity"); err == nil {
		r := strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;")
		_ = exec.Command(z, "--error", "--title=青简", "--width=640", "--text="+r.Replace(msg)).Run() //nolint:gosec // zenity from PATH, our own message
		return
	}
	if k, err := exec.LookPath("kdialog"); err == nil {
		_ = exec.Command(k, "--title", "青简", "--error", msg).Run() //nolint:gosec // kdialog from PATH, our own message
	}
}
