<p align="center">
  <img src="../assets/brand/icon-rounded-256.png" width="96" height="96" alt="Qingjian logo" />
</p>

<h1 align="center">Qingjian 青简</h1>

<p align="center">Read slower · think deeper<br/>An open-source, self-hosted reader for novels and comics</p>

<p align="center">
  <a href="https://github.com/bishuan/Qingjian/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/bishuan/Qingjian/actions/workflows/ci.yml/badge.svg" /></a>
  <a href="../LICENSE"><img alt="License: GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-5A9E96" /></a>
  <a href="https://github.com/bishuan/Qingjian/pkgs/container/qingjian"><img alt="Docker" src="https://img.shields.io/badge/docker-ghcr.io%2Fbishuan%2Fqingjian-3A7D77" /></a>
</p>

<p align="center"><a href="../README.md">中文</a> · <b>English</b></p>

---

Qingjian puts the **novels, technical books and comics** in your own folders on one shelf. One `docker run` on your NAS, VPS or laptop; books and reading data stay on your server, and nothing is sent anywhere by default.

> Current release: **v0.4.1 (released 2026-12-30)**: **series** on the shelf and a choosable import location; highlights, notes, ideas, Markdown export and **AI reading help**; **listening** (offline voices on Android, including a narrator voice you can preview, browser voices on the Web, plus server-proxied cloud voices on both); **live sync** between phone, browser and desktop (progress, notes, shelf groups, reading preferences, reading time); a Windows / macOS / Linux **desktop app** (local mode with no login, offline; optionally connects to a sync server and transfers books). The **Android app** is standalone and offline, with a server only for optional sync (see [Android app](#android-app-preview)). iOS is not planned for now — see the [roadmap](#roadmap). The interface is in Chinese by default with an English translation.
>
> What changed in each version: [CHANGELOG](../CHANGELOG.md) (Chinese) and [Releases](https://github.com/bishuan/Qingjian/releases).

## Screenshots

| Library | Reading |
|---|---|
| ![Library](images/shelf-v0.1.1.png) | ![Reader](images/reader-v0.1.1.png) |
| **Manga · two-page spread, right to left** | **Webtoon · vertical scroll** |
| ![Manga](images/comic-manga-v0.1.1.jpg) | ![Webtoon](images/comic-webtoon-v0.1.1.jpg) |

### Android app (emulator, airplane mode)

Taken by CI: Maestro walks the app on an Android emulator in airplane mode, with no server, on every `main` build.

| First launch | Shelf on the phone | Highlights and notes | Notes tab |
|---|---|---|---|
| ![First launch: empty shelf, import from the phone](images/app/empty-shelf.jpg) | ![Shelf](images/app/shelf.jpg) | ![Reader with highlights and notes](images/app/reader-notes.jpg) | ![Notes tab](images/app/notes.jpg) |
| **Comics** | **Dark mode** | **English UI** | |
| ![Comic](images/app/comic.jpg) | ![Dark shelf](images/app/shelf-dark.jpg) | ![Settings in English](images/app/settings-en.jpg) | |

<!-- Screenshot slots: regenerate with `make e2e` and replace the files in docs/images/ -->

## Features (M1)

- **Interface** — celadon palette with frosted glass on the chrome only (sidebar, toolbars; book text and comic pages stay solid, and "reduce transparency" falls back to solid), light / dark, Chinese / English. The sidebar collapses to an icon rail in narrow windows.
- **Library shelf** — setup lands straight on the shelf; continue-reading card, today's reading ring, filters (all / reading / comics / fiction / pro / finished), ⌘K search, generated covers for books without one, badges for pro books and manga / colour / webtoon comics; admins can remove books from the shelf (a removed file is not re-added by the next scan and can be restored in Settings).
- **Import** — "Import books" on the shelf, or drop files anywhere on it (several at once); per-file progress with cancel; type checked by extension plus magic bytes; identical content is never stored twice. Imports go to the `uploads` library in the data folder by default; any writable library can be chosen in Settings.
- **Libraries** — add folders on the server (pick them with the directory browser or type the path); fsnotify watching plus a periodic full scan (network drives on NAS often miss inotify); de-duplication by content hash, so renaming or moving a file keeps your progress.
- **Formats** — EPUB (OPF metadata, TOC, cover), TXT (UTF-8 / GBK / Big5 and chapter detection; converted to EPUB on the server), CBZ / ZIP / CBR (RAR 1.5–5) / CB7 (7z) comics (ComicInfo.xml, natural sort, episodes from sub-folders or "第N话 / Ch.N" names; pure-Go extraction), PDF (metadata and outline; rendered client-side by pdf.js with range requests, scans included; old browsers and Android WebViews that were never updated get pdf.js's legacy build automatically), MOBI / AZW3 / FB2 (title, author, cover).
- **Novel reader** — built on [foliate-js](https://github.com/johnfactotum/foliate-js); paper / green / sepia / night themes, font size 14–26, serif / kai / sans fonts, three line spacings, paged or scrolled; contents and bookmarks; positions stored as EPUB CFIs and synced to the server.
- **Highlights and notes (M2)** — selecting text brings up a toolbar: highlight (celadon / amber / mist blue / begonia, marker style), note (a thought plus tags), idea, copy; tap a highlight to recolour, edit or delete it. On the Web: a collapsible "notes in this book / ideas" panel beside the text, margin notes, a Notes tab in the contents drawer; the Notes page groups by book and chapter with All / Highlights / Thoughts / AI filters and jumps back to the passage with a flash; the Ideas page is a masonry with a capture bar, ⌘⇧N from anywhere and links back to the source; Markdown export for one book or all. The Android app does the same with a native toolbar after a long press, with Notes and Ideas tabs and Markdown sharing. PDF selections can be saved and jumped back to, but highlights are not drawn on PDF pages; comics have no highlighting.
- **AI reading help (M2)** — "Ask AI" on a selection, the AI button in the reader's top bar or ⌘J (Web), "AI reading help" in the reader menu (Android), and "Read this chapter with AI" on the shelf's continue card and in each book's menu (Web, not for comics; on Android it is in the long-press menu). The panel quotes the passage and offers Explain / Example / Glossary / Chapter summary / Quiz me, free follow-up questions (the context is the selection, the book and the chapter), and a style: concise, detailed or guiding questions. Answers stream in; a failure says why (invalid key, out of quota, rate limited, network) and can be retried. Any answer can be saved as a note (with an AI badge, under the Notes page's AI filter) or as an idea, keeping the passage's location. Bring your own OpenAI-compatible endpoint (OpenAI, DeepSeek, Qwen, a local Ollama…): base URL, API key and model in Settings, with a connection test. "Send only the selection" is on by default: only the selected text, the book title and the chapter title are sent. AI is the only feature besides sync that needs the network. On the Web, requests go through your Qingjian server, which keeps the key encrypted (AES-256-GCM); the Android app calls your endpoint straight from the phone with the key in the system keystore — **no Qingjian server needed**. Both only ever show the key's last four characters.
- **Listening (M3)** — Listen in the reader's toolbar, Read aloud in the selection toolbar (from the selected sentence), or Listen on the shelf's Continue reading card. The player at the bottom has previous / play-pause / next sentence, the sentence being read with the chapter's progress, speed (0.8×–2.0×), voice and a sleep timer (15 / 30 / 60 minutes or end of chapter); the sentence is highlighted in the book with automatic page turns, and the position heard is saved as reading progress. It reads with the browser's own **system voices** (Web Speech API, offline) by default; under Settings → Listen you can add an OpenAI-compatible speech endpoint (`/audio/speech`) for a **cloud voice**, called through your Qingjian server with the key encrypted there; sentences already read are cached on the server (512 MB by default), so hearing them again costs nothing, and if the cloud voice fails the system voice takes over. While listening, the lock screen / system media hub / media keys show the chapter, the book and its cover, with play-pause and previous / next sentence (Media Session API; absent where the browser lacks it). For offline listening on Android (and the same cloud voice through the sync server) see [Android app](#android-app-preview). PDFs and comics cannot be read aloud.
- **Comic reader** — webtoon / paged / manga modes (remembered per work; aspect ratio ≥ 2.5 selects webtoon, Japanese metadata selects manga), single or double page (manga shows the right page first), 30 / 40 / 30 tap zones with a 1.8 s guide, reversed slider in manga mode, thumbnails, episode list, preloading of the next 5 pages; pages are scaled and cached by width on the server.
- **Security** — first-run admin setup; argon2id passwords; only hashes of session tokens are stored; login rate limiting; book content renders in iframes under a CSP that blocks book scripts; library paths are confined against traversal.
- **Deployment** — a single Go binary (Web UI embedded) serves Web and API on one port; SQLite in WAL mode (pure Go, no CGO); amd64 / arm64 images.

## Quick start

### Docker (recommended)

```bash
docker run -d --name qingjian -p 8080:8080 \
  -v /volume1/books:/books:ro \
  -v /volume1/qingjian:/data \
  ghcr.io/bishuan/qingjian:latest
```

Open <http://localhost:8080> and create the administrator account. The folder mounted at `/books` is registered automatically; add more under Settings → Libraries.

Or use [`deploy/docker-compose.yml`](../deploy/docker-compose.yml) (mounts the example library):

```bash
docker compose -f deploy/docker-compose.yml up -d   # or: make up
```

### Kiri

[Kiri](https://runkiri.com) speaks the Docker API, Compose and buildx, so the `docker run` / `docker compose` commands above work unchanged; no separate image is needed. Kiri gives each container a name address, so after starting you can also open <http://qingjian.kiri.localhost> without remembering the port. The image ships amd64 and arm64, so Apple silicon Macs run it natively.

```bash
docker context use kiri   # already the default after installing Kiri
docker compose -f deploy/docker-compose.yml up -d   # or: kiri run -d --name qingjian -v ~/Books:/books:ro -v qingjian-data:/data ghcr.io/bishuan/qingjian:latest
```

### Binary

```bash
QJ_DATA_DIR=./data QJ_LIBRARIES=/path/to/books ./qingjian
```

### Android app (preview)

A **standalone native Android app** (not a web wrapper) that **needs no server**: it opens on your shelf, imports books from the phone, and keeps books, reading progress, highlights, notes and ideas on the phone — it works fully offline (airplane mode included). Your self-hosted Qingjian server is just an option under Settings → Sync (optional). iOS comes later.

1. **Download the APK**: get `qingjian-v0.4.1-android.apk` from [Releases](https://github.com/bishuan/Qingjian/releases/latest) (no login needed; check it against the `.sha256` beside it). For the latest development build, download `qingjian-android-apk` under Artifacts of the latest green [CI](https://github.com/bishuan/Qingjian/actions/workflows/ci.yml) run (requires a GitHub login). The APK is currently signed with a debug key; when it switches to a release key you'll need to uninstall before installing.
2. **Install**: open the APK on the phone and allow installing unknown apps. Android 7.0+ (arm64 / armv7 / x86_64).
3. **Import books**: the first launch shows an empty shelf; tap Import to pick files or a whole folder (the system picker — no storage permission needed), or use "Open with → 青简" in a file manager. Import happens on the phone: EPUB, TXT (UTF-8 / GBK / Big5 and chapters detected, converted to EPUB), PDF (bundled pdf.js; the first page becomes the cover), MOBI / AZW3 / FB2, CBZ / ZIP / CBR (RAR) / CB7 (7z) comics (extracted locally; native paging / manga / webtoon; RAR and 7z are unpacked offline on the phone by the same pure-Go code the server uses, and a password-protected archive is refused with a clear message).
4. **Reading and notes**: the reader is the same engine as the Web, bundled in the APK and loaded offline; long-press to highlight, write a note, capture an idea or ask AI; Notes and Ideas have their own tabs and share as Markdown.
   **Listening (听书)**: tap Listen on the Continue reading card on the shelf or in the reader menu, or Read aloud on a selection; the player has previous / next sentence, speed, voice and a sleep timer (including "end of chapter"), the sentence being read is highlighted in the book with automatic page turns, a mini player stays at the bottom of the app, and it keeps reading in the background and on the lock screen. It uses the phone's **system voice** by default; for better voices, download a voice pack on demand under Settings → Listening, synthesized by the built-in offline engine [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) (Apache-2.0) — fully offline once downloaded:

   | Pack | Voices | Size | License |
   |---|---|---|---|
   | Standard (recommended) | MeloTTS Chinese/English female | 167 MB | MIT |
   | Multi-voice | Kokoro int8 v1.1: gentle female, calm male | 147 MB | Apache-2.0 |
   | Light | AISHELL-3 (icefall VITS) Chinese female / male | 31.6 MB | Apache-2.0 |

   All packs come from k2-fsa/sherpa-onnx's [`tts-models`](https://github.com/k2-fsa/sherpa-onnx/releases/tag/tts-models) release and are not bundled in the APK; if GitHub is slow, enter a mirror on the same page (the file name is appended, or put `{file}` where it goes). The built-in engine runs on arm64 and x86_64; 32-bit phones use the system voice. Downloading a voice pack is the only thing besides sync and AI reading help that goes online.
   **Cloud voice via the sync server (optional)**: when you are connected and signed in to a sync server whose owner set up a cloud voice there (Settings → Listen on the Web), the app's voices include "Cloud voice (via the sync server)": each sentence is read by the server's speech endpoint and cached there, and the key never leaves the server; if the server cannot be reached or fails, an offline voice takes over and the app says why. Without a server the option cannot be chosen and nothing goes online for it.
   **AI reading help**: enter an OpenAI-compatible base URL, model and API key in Settings → AI reading help (the key stays in the system keystore and only its last four characters are shown); the app calls that endpoint straight from the phone, through no server. It is the only feature besides sync and voice-pack downloads that goes online. Settings shows the library on the phone, reading time, theme and language; long-press a cover for details or to remove a book.
5. **Sync (optional)**: under Settings → Sync (optional), enter your server's address (e.g. `http://192.168.1.10:8080`; plain HTTP is fine on a LAN, use an HTTPS reverse proxy on the internet) and sign in — a fresh server walks you through creating the admin. Then browse the server's library, download books onto the phone, and Sync now: books downloaded from the server sync progress and highlights / notes, and all ideas sync (last write wins). The token is kept in the Android keystore. Without a server, everything in the app still works.

> Sync needs server v0.1.1 or newer (`ghcr.io/bishuan/qingjian:latest`). Books imported on the phone aren't linked to the same book on the server yet, so their highlights stay on the phone (ideas still sync).

### Desktop app (preview, unsigned)

A Windows / macOS / Linux app ([Wails v3](https://wails.io)): the Web UI in a native window, with the Qingjian server core running inside the app. **No server and no sign-in**: it opens on your shelf, and books, progress, highlights, notes and the AI settings stay on this computer and work offline.

1. **Download an installer** (recommended) for your platform from [Releases](https://github.com/bishuan/Qingjian/releases) (`vX.Y.Z` is the version, `X.Y.Z` the same without the `v`):
   - **Windows 10 / 11**: `qingjian-desktop-vX.Y.Z-windows-amd64-setup.exe`. The installer speaks English or Chinese, following the system language. By default it installs **for you only** into `%LOCALAPPDATA%\Programs\Qingjian` and **needs no administrator rights** ("for all users" installs into Program Files and asks for them). It adds a Start menu shortcut, an optional desktop shortcut, and Qingjian to "Open with" for .epub / .cbz / .cbr / .cb7 / .pdf / .txt / .mobi / .fb2 (**your default programs are left alone**). When the WebView2 runtime is missing it downloads and installs it (Windows 10/11 usually have it). Uninstall in Settings → Apps; the uninstaller **keeps your library** (`%LOCALAPPDATA%\Qingjian`) unless you tick the box. The installer is not signed: if SmartScreen warns, choose "More info → Run anyway". Silent install: `setup.exe /S` (`/AllUsers` for all users, run as administrator; `/NoDesktopShortcut` skips the desktop shortcut); silent uninstall: `uninstall.exe /S` (`/PURGE` also deletes the library).
   - **macOS 12+**: `qingjian-desktop-vX.Y.Z-macos-universal.dmg` (Apple silicon and Intel). Open it and drag "Qingjian" onto Applications; the app is not signed, so the first time **right-click → Open** it in Applications (or run `xattr -dr com.apple.quarantine /Applications/Qingjian.app`).
   - **Debian 13+ / Ubuntu 24.04+**: `qingjian-desktop_X.Y.Z_amd64.deb` or `qingjian-desktop_X.Y.Z_arm64.deb`; install with `sudo apt install ./qingjian-desktop_X.Y.Z_amd64.deb` (pulls in GTK 4, WebKitGTK 6.0 and the rest). It installs `/usr/bin/qingjian-desktop` with a menu entry, icons and "Open with"; `sudo apt remove qingjian-desktop` removes it and keeps the library (`~/.local/share/Qingjian`). Ubuntu 23.10+ / 24.04 restrict unprivileged user namespaces through AppArmor, which WebKitGTK's sandbox needs: where that restriction is on, the package installs and loads the AppArmor profile `/etc/apparmor.d/qingjian-desktop` (for `/usr/bin/qingjian-desktop` only, see below) and `apt purge` deletes it.
   - **Fedora 39+**: `qingjian-desktop-X.Y.Z-1.x86_64.rpm` or `.aarch64.rpm`: `sudo dnf install ./qingjian-desktop-X.Y.Z-1.x86_64.rpm`.

   Checksums are in the release's `SHA256SUMS` (`sha256sum -c SHA256SUMS --ignore-missing`). Releases carry the desktop app from v0.3.0 and the installers from the next version; to try the latest main, take the Artifacts at the bottom of the latest green [CI](https://github.com/bishuan/Qingjian/actions/workflows/ci.yml) run (needs a GitHub login): `qingjian-desktop-Windows`, `qingjian-desktop-macOS`, `qingjian-desktop-Linux`, `qingjian-desktop-Linux-arm64`, each with both the installers and the portable package.
2. **Portable packages** (alternative, nothing to install): `qingjian-desktop-vX.Y.Z-windows-amd64.zip`, `qingjian-desktop-vX.Y.Z-macos-universal.zip`, `qingjian-desktop-vX.Y.Z-linux-amd64.tar.gz` and `qingjian-desktop-vX.Y.Z-linux-arm64.tar.gz`, also unsigned:
   - **Windows**: unzip and run `qingjian-desktop.exe`; if SmartScreen warns, choose "More info → Run anyway". Needs the WebView2 runtime (built into Windows 10/11).
   - **macOS**: unzip `Qingjian.app` and **right-click → Open** the first time (or run `xattr -dr com.apple.quarantine Qingjian.app`), then move it to Applications.
   - **Linux**: needs GTK 4 and WebKitGTK 6.0 (Ubuntu 24.04+, Debian 13+, Fedora 39+; `sudo apt install libgtk-4-1 libwebkitgtk-6.0-4`). Unpack and run `./install.sh`: it installs into `~/.local/bin` with a menu entry and "Open with" for books (`sudo ./install.sh` installs for all users under `/usr/local`); `./qingjian-desktop` also runs in place.
     **AppArmor on Ubuntu 23.10+ / 24.04**: these releases restrict unprivileged user namespaces by default (`kernel.apparmor_restrict_unprivileged_userns=1`), which WebKitGTK's web sandbox (bubblewrap) needs, so the window cannot open. When `install.sh` (or the .deb) sees that restriction it asks for sudo, installs the AppArmor profile `/etc/apparmor.d/qingjian-desktop` and loads it with `apparmor_parser -r`. The profile lets only this program (and the sandbox processes it starts) create user namespaces and confines nothing else, like Ubuntu's profiles for Chrome and Epiphany; **WebKit's sandbox stays on and sysctl is left alone**. Run without the profile, the app explains the problem and prints the fix (in the terminal, and in a dialog on the desktop) instead of crashing:
     ```sh
     ./qingjian-desktop --apparmor-profile | sudo tee /etc/apparmor.d/qingjian-desktop >/dev/null
     sudo apparmor_parser -r /etc/apparmor.d/qingjian-desktop
     ```
     The profile matches the program's absolute path, one per machine, pointing at the latest install: after moving the program, run `install.sh` (or the two commands above) again; `./install.sh --uninstall` removes the profile too. `~/.local/bin` is writable by you, and several users on one machine still share one profile, so prefer the .deb (always `/usr/bin`) or `sudo ./install.sh` into `/usr/local/bin`. **Do not mix the .deb and `install.sh` on one machine**: both write the same profile, and the later one wins.
3. **Import**: drag files onto the window, or click "Import" for the system file dialog; the formats are the Web's (EPUB, TXT, PDF, MOBI / AZW3 / FB2, CBZ / CBR / CB7). Imported books are copied into the data folder. In Settings → Libraries, "Browse" opens the system folder dialog to add a local folder as a library: the books stay where they are and Qingjian scans and watches it.
4. **Command line and "Open with"**: `qingjian-desktop book.epub` imports and opens the book, `qingjian-desktop folder/` adds the folder as a library; choosing Qingjian in "Open with" does the same (the Windows installer, the .deb / .rpm and `install.sh` register these file types and the macOS `.app` declares them; with the Windows portable zip, pick `qingjian-desktop.exe` in "Open with" yourself). When the app is already open, the book goes to the open window instead of starting a second instance.
5. **AI reading help**: fill in an OpenAI-compatible endpoint in Settings → AI; requests go through the app's built-in server proxy and the API key is stored on this computer encrypted with AES-256-GCM.
6. **Connect a sync server (optional)**: in Settings → Sync, enter the address of your own Qingjian server, a username and a password. The library on this computer stays the main one: once connected, reading progress, bookmarks, highlights, notes and ideas sync both ways, live, with the Android app and the web (the app's sync protocol: last writer wins, a note edited on both sides keeps the other text as a conflict copy). Progress, bookmarks and notes sync for books both sides have (matched by file content); ideas all sync. Book files do not move by default: "On the server" at the end of the shelf lists the books only on the server, each with "Download to this computer", and a book only here has "Upload to the server" in its menu, with progress; books are matched by file content, so none is duplicated, and once a file has moved its progress and notes sync. Settings → Sync can turn on "Download new books from the server automatically" and "Upload new books from this computer automatically" (both off by default). Offline it works as before and catches up once the server is back. "Disconnect" only stops syncing and forgets the server; every book and note stays here. The sign-in (a session token, never the password) is kept in the system keyring (Windows Credential Manager, macOS Keychain, the Linux Secret Service), or encrypted in the data folder when there is none.
7. **System tray**: the tray icon shows / hides the window, opens a recently read book and quits. Settings → Desktop can turn on "Close to the tray" (off by default: closing the window quits). Linux needs a desktop with a tray (KDE, Xfce, Cinnamon; GNOME with the AppIndicator extension); without one there is no icon and the option is unavailable.
8. **Update check**: at start-up the app asks GitHub for the latest release; when there is a newer one, a small notice at the bottom of the window links to its release page, and you download and install it yourself (the packages are unsigned, so the app never downloads or replaces itself). Turn it off or check by hand in Settings → Desktop.

Data folder: Linux `~/.local/share/Qingjian`, macOS `~/Library/Application Support/Qingjian`, Windows `%LOCALAPPDATA%\Qingjian` (move it with `--data` or `QINGJIAN_DESKTOP_DATA`). The built-in server listens only on a random `127.0.0.1` port and only accepts the one-time key the window opens with, so neither the LAN nor other programs on the computer can use it. Code signing, installing updates automatically and global shortcuts come in later versions.

### Configuration

Environment variables win over `<data dir>/config.yaml` (`/data/config.yaml` in Docker; see [`deploy/config.example.yaml`](../deploy/config.example.yaml)).

| Variable | Default | Meaning |
|---|---|---|
| `QJ_LISTEN` | `:8080` | Listen address |
| `QJ_DATA_DIR` | `./data` (Docker: `/data`) | Database, covers and cache |
| `QJ_CONFIG` | `<data dir>/config.yaml` | Config file |
| `QJ_CACHE_DIR` | `<data dir>/cache` | Scaled pages and TXT conversions |
| `QJ_LIBRARIES` | empty (Docker: `/books`) | Folders registered at start-up, `:`-separated |
| `QJ_SCAN_INTERVAL` | `30m` | Periodic full scan, `0` disables |
| `QJ_WATCH` | `true` | Watch folders with fsnotify |
| `QJ_MULTI_USER` | `false` | Multi-user mode (single-user by default) |
| `QJ_SESSION_TTL` | `720h` | Session lifetime |
| `QJ_SECURE_COOKIES` | `false` | Set to `true` behind an HTTPS reverse proxy |
| `QJ_LOG_LEVEL` | `info` | `debug` / `info` / `warn` / `error` |
| `QJ_MAX_UPLOAD_SIZE` | `2GB` | Size limit per imported file, e.g. `500MB`, `4GB` |
| `QJ_BROWSE_ROOT` | `/` | Root of the admin directory browser in Settings |
| `QJ_TTS_CACHE_SIZE` | `512MB` | Size cap of the cloud-voice audio cache for listening (`<cache dir>/tts`, least recently used first out); `0` disables it |
| `QJ_SECRET_KEY` | empty | Master key that encrypts AI and listening API keys (32 bytes in base64, `openssl rand -base64 32`); when empty, `secret.key` (mode 0600) is generated in the data directory on first start — back it up with the data directory |

Put HTTPS in a reverse proxy: [`deploy/Caddyfile.example`](../deploy/Caddyfile.example), [`deploy/nginx.conf.example`](../deploy/nginx.conf.example). Live sync uses `GET /api/sync/events` (Server-Sent Events, a long-lived connection): the examples turn buffering and compression off for it (nginx `proxy_buffering off`, `proxy_read_timeout 1h`; Caddy `flush_interval -1`, no `encode`). The server itself sends `X-Accel-Buffering: no` and `Cache-Control: no-cache` and a heartbeat every 25 s; with another proxy, disable buffering for that path and keep its idle timeout above 25 s.

### Sync

The server is where every client's data meets: the Android App's local library (works offline) and the Web / desktop clients sync reading progress, bookmarks, highlights, notes and ideas through `GET /api/sync/pull` and `POST /api/sync/push`; books added to or removed from a library are announced too.

- **Live**: when one device changes something, the server tells every online device of that account over `GET /api/sync/events` (only "there is a newer cursor"; the device then pulls). Web pages refresh by themselves; the Android App keeps the connection while it is in the foreground, pulls about 0.3 s after a notification and pushes about 1.5 s after a local change (4 s for page turns), disconnects in the background or offline, and syncs once when it comes back.
- **Reading position**: when another device is further on, the page you are reading does not move; you are asked "Another device is at X. Jump there?".
- **Conflicts**: each record is compared on a hybrid logical clock (HLC), last writer wins; when the text of the same note or idea was edited on both sides, the newer text stays and the older one is kept as a separate conflict copy (a note tagged `冲突副本`, an idea starting with 【冲突副本】), so nothing is lost. A highlight's colour and text, and a shelf group's name and order, merge field by field: a colour change (or a group rename) on one device and a text change (or a reorder) on another both survive. Deletes are tombstones; an edit made after a delete brings the record back; tombstones are kept for 90 days.

## Development

Requires Go ≥ 1.27, Node 22 and pnpm.

```bash
git clone --recurse-submodules https://github.com/bishuan/Qingjian.git
cd Qingjian
make deps      # foliate-js submodule + JS dependencies
make dev       # Go server on :8080 + Vite on :5173 (serves examples/library)
make test      # go test + vitest
make build     # build the Web UI, embed it, produce bin/qingjian
make e2e       # Playwright walkthroughs (import, M1 flow, formats); screenshots in screenshots/e2e
make desktop   # desktop app (Linux needs libgtk-4-dev libwebkitgtk-6.0-dev) → apps/desktop/bin/qingjian-desktop
make e2e-desktop # desktop smoke: Playwright on the headless mode + real-window screenshots under Xvfb
```

`E2E_OLD_ENGINE=1 scripts/e2e.sh formats` hides built-ins that only new browsers have, like an Android WebView that was never updated, and checks the fallback path (CI runs it on every push).

The Android app lives in `apps/mobile` (Expo SDK 58 + Expo Router). Local development needs the Android SDK and JDK 17: `pnpm --filter @qingjian/mobile generate` builds the reading page and icons, then `npx expo run:android` in `apps/mobile`. CI builds the APK with `expo prebuild` + Gradle and walks it on an emulator with Maestro (`apps/mobile/maestro/`): the first run and the full walkthrough run in airplane mode (import, reading, highlights, notes, ideas, PDF, comics), then the network comes back, AI reading help is tested straight from the phone against a fake OpenAI server on the host, and sync is tested against a server started in CI. `scripts/e2e.sh ai` walks the Web's AI reading help against `scripts/fake-openai.mjs` (streams a fixed answer, simulates 401 / quota / rate limits). `scripts/e2e.sh app-reader` opens the app's offline reading page from file:// in Chromium and checks that EPUB / TXT / PDF open both when the page reads the file itself and when the file is streamed over the bridge.

### Project layout

```text
Qingjian/
├─ apps/        Client apps: web (React 19 + Vite), mobile (Expo · Android), desktop (Wails v3, embeds server/pkg/engine)
├─ server/      Go server (its own Go module): cmd/qingjian entry, internal/* modules, embeddable pkg/engine
├─ packages/    Shared TS packages: reader (foliate-js adapter, submodule in reader/vendor/), comic, core, api, tokens, i18n, tsconfig
├─ docs/        PRD, design requirements, architecture, this README and screenshots
├─ deploy/      Dockerfile, docker-compose.yml, reverse-proxy and config examples
├─ e2e/         Playwright walkthroughs and the test library
├─ examples/    Sample library (public-domain texts + original sample comics)
├─ scripts/     Dev and E2E scripts (dev.sh, e2e.sh)
├─ assets/      Brand icons and artwork
└─ .github/     CI, issue / PR templates, contributing guide, code of conduct, security policy
```

API reference: `/api/docs` on a running server (OpenAPI 3.1 at `/api/openapi.json`).

See [CONTRIBUTING.md](../.github/CONTRIBUTING.md) to contribute.

## Roadmap

| Milestone | Scope |
|---|---|
| **M1 · Read** (v0.1.0–v0.1.2, released) | Library scanning, metadata, file service, auth; Web shelf and reader, three comic modes, progress |
| **M2 · Understand** (v0.2.0, released) | Highlights, notes, ideas, Markdown export; AI reading help (OpenAI-compatible) — on the Web and the Android app |
| **M3 · Listen** (done in v0.3.0) | Listening with sentence highlighting. Phase 1 (Android): system voice + on-demand voice packs for the built-in offline engine sherpa-onnx, background and lock-screen playback, mini player, sleep timer; phase 2: listening on the Web (Web Speech API, read aloud from a selection, system media controls) and a server-side OpenAI-compatible TTS proxy with caching (cloud voices), which the Android app can use through the sync server (falling back to its offline engine) |
| M4 · Everywhere | Sync API, OPDS, Expo app, Wails desktop app, offline (the Android app shipped early: a standalone offline shelf, reader, comics and notes, with optional server sync; CBR / CB7 on the phone and linking phone imports to the same server books by content hash are done; the desktop app is in preview: local mode (no sign-in, offline, file arguments, single instance) and phase 2's connected mode (optional sync server), system tray and update notice are done; iOS undecided) |
| M5 · Beyond | AI comic translation, ask-AI on a panel, term annotations |

## Credits & license

- Reading engine: [foliate-js](https://github.com/johnfactotum/foliate-js) (MIT).
- Texts in the example library are in the public domain, taken from [Chinese Wikisource](https://zh.wikisource.org/); the sample comics are original to this project (AI-generated art), for demonstration only.
- Qingjian is released under the [GNU GPL-3.0](../LICENSE).
