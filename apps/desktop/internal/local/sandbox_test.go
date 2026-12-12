package local

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

func TestAppArmorProfile(t *testing.T) {
	p, err := AppArmorProfile("/home/u/.local/bin/qingjian-desktop")
	if err != nil {
		t.Fatal(err)
	}
	for _, want := range []string{
		"abi <abi/4.0>,",
		`profile qingjian-desktop "/home/u/.local/bin/qingjian-desktop" flags=(unconfined) {`,
		"  userns,",
		"include if exists <local/qingjian-desktop>",
	} {
		if !strings.Contains(p, want) {
			t.Errorf("profile lacks %q:\n%s", want, p)
		}
	}
	for _, bad := range []string{"relative/qingjian-desktop", "/opt/q*/qingjian-desktop", `/a"b/qingjian-desktop`, "/a{b}/x"} {
		if _, err := AppArmorProfile(bad); err == nil {
			t.Errorf("AppArmorProfile(%q): want an error", bad)
		}
	}
}

// fakeProbe: restrict is the sysctl's content ("" = no such file), bwrapOut
// and bwrapErr what bwrap returns ("" path = not installed).
func fakeProbe(restrict, bwrap, label string, bwrapErr error, env map[string]string) (SandboxProbe, *int) {
	runs := 0
	return SandboxProbe{
		ReadFile: func(name string) ([]byte, error) {
			switch {
			case name == restrictSysctl && restrict != "":
				return []byte(restrict + "\n"), nil
			case name == "/proc/self/attr/apparmor/current" && label != "":
				return []byte(label + "\n"), nil
			}
			return nil, os.ErrNotExist
		},
		LookPath: func(name string) (string, error) {
			if name == "bwrap" {
				if bwrap == "" {
					return "", exec.ErrNotFound
				}
				return bwrap, nil
			}
			return "/usr/bin/" + name, nil
		},
		Run: func(name string, args ...string) ([]byte, error) {
			runs++
			if name != bwrap || strings.Join(args, " ") != "--ro-bind / / /usr/bin/true" {
				return nil, errors.New("unexpected command " + name + " " + strings.Join(args, " "))
			}
			if bwrapErr != nil {
				return []byte("bwrap: setting up uid map: Permission denied\n"), bwrapErr
			}
			return nil, nil
		},
		Getenv: func(k string) string { return env[k] },
	}, &runs
}

func exitError(t *testing.T) error {
	t.Helper()
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	err = exec.Command(sh, "-c", "exit 1").Run()
	var ee *exec.ExitError
	if !errors.As(err, &ee) {
		t.Fatalf("want an ExitError, got %v", err)
	}
	return err
}

func TestCheckWebKitSandbox(t *testing.T) {
	denied := exitError(t)
	const exe = "/home/u/.local/bin/qingjian-desktop"

	// Restricted, no profile, bwrap fails → a readable error with the fix.
	p, runs := fakeProbe("1", "/usr/bin/bwrap", "unconfined", denied, nil)
	err := CheckWebKitSandbox(p, exe)
	var se *SandboxError
	if !errors.As(err, &se) || *runs != 1 {
		t.Fatalf("want *SandboxError after one bwrap run, got %v (%d runs)", err, *runs)
	}
	msg := se.Error()
	for _, want := range []string{
		"apparmor_restrict_unprivileged_userns",
		exe + " --apparmor-profile | sudo tee /etc/apparmor.d/qingjian-desktop",
		"sudo apparmor_parser -r /etc/apparmor.d/qingjian-desktop",
		"install.sh",
		"setting up uid map: Permission denied",
	} {
		if !strings.Contains(msg, want) {
			t.Errorf("message lacks %q:\n%s", want, msg)
		}
	}
	if strings.Contains(msg, "AppArmor label") {
		t.Errorf("unconfined: no label note expected:\n%s", msg)
	}

	// A profile is attached (say the program moved): the note says so.
	p, _ = fakeProbe("1", "/usr/bin/bwrap", "other (enforce)", denied, nil)
	if err := CheckWebKitSandbox(p, exe); err == nil || !strings.Contains(err.Error(), "other (enforce)") {
		t.Errorf("want the label in the message, got %v", err)
	}

	// A path with a space is quoted for the shell.
	if m := (&SandboxError{Exe: "/opt/My Apps/qingjian-desktop"}).Error(); !strings.Contains(m, "'/opt/My Apps/qingjian-desktop' --apparmor-profile") {
		t.Errorf("path not quoted:\n%s", m)
	}

	for name, c := range map[string]struct {
		restrict, bwrap string
		bwrapErr        error
		env             map[string]string
		wantRuns        int
	}{
		"profile installed (bwrap works)": {"1", "/usr/bin/bwrap", nil, nil, 1},
		"restriction off":                 {"0", "/usr/bin/bwrap", denied, nil, 0},
		"no AppArmor sysctl":              {"", "/usr/bin/bwrap", denied, nil, 0},
		"no bwrap":                        {"1", "", denied, nil, 0},
		"sandbox turned off by the user":  {"1", "/usr/bin/bwrap", denied, map[string]string{"WEBKIT_DISABLE_SANDBOX_THIS_IS_DANGEROUS": "1"}, 0},
	} {
		p, runs := fakeProbe(c.restrict, c.bwrap, "unconfined", c.bwrapErr, c.env)
		if err := CheckWebKitSandbox(p, exe); err != nil || *runs != c.wantRuns {
			t.Errorf("%s: got %v after %d bwrap runs, want nil after %d", name, err, *runs, c.wantRuns)
		}
	}
}

func TestParseArgsAppArmorProfile(t *testing.T) {
	a, err := ParseArgs([]string{"--apparmor-profile"}, &strings.Builder{})
	if err != nil || !a.AppArmorProfile {
		t.Fatalf("got %+v, %v", a, err)
	}
}

// install.sh writes the same profile as --apparmor-profile.
func TestInstallShProfileMatches(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("POSIX sh")
	}
	sh, err := exec.LookPath("sh")
	if err != nil {
		t.Skip("no sh")
	}
	src, err := os.ReadFile(filepath.Join("..", "..", "packaging", "linux", "install.sh"))
	if err != nil {
		t.Fatal(err)
	}
	var fn []string
	on := false
	for _, line := range strings.Split(string(src), "\n") {
		if strings.HasPrefix(line, "write_profile()") {
			on = true
		}
		if on {
			fn = append(fn, line)
			if line == "EOF" {
				break
			}
		}
	}
	if len(fn) < 3 {
		t.Fatal("write_profile not found in install.sh")
	}
	const exe = "/home/u/.local/bin/qingjian-desktop"
	script := strings.Join(fn, "\n") + "\n}\nwrite_profile " + exe + "\n"
	got, err := exec.Command(sh, "-c", script).Output()
	if err != nil {
		t.Fatal(err)
	}
	want, _ := AppArmorProfile(exe)
	if string(got) != want {
		t.Errorf("install.sh profile differs from AppArmorProfile:\n--- install.sh\n%s--- Go\n%s", got, want)
	}
}
