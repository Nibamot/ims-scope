# IMS-Scope development

## Build from the source

You can build the application using this repository.

### Prerequisites

The only native module IMS-Scope uses is
[node-pty](https://www.npmjs.com/package/node-pty), which ships prebuilt,
ABI-stable (N-API) binaries for every platform we support. There is therefore
no need for a C/C++ compiler, Python, or Visual Studio build tools to build or
run the app.

On Linux you still need the shared libraries Electron requires at runtime, for
example:

```sh
# Debian/Ubuntu
apt install libnss3
```

Use [NVM](https://github.com/nvm-sh/nvm) or
[mise-en-place](https://mise.jdx.dev/) or
[windows-nvm](https://github.com/coreybutler/nvm-windows) to install the
required Node.js version.

From the root of this repository:

```sh
nvm install
# or
mise settings add idiomatic_version_file_enable_tools node
mise install
# or
winget install CoreyButler.NVMforWindows
nvm install 24.22.3
nvm use 24.22.3
```

Install Pnpm (if is not yet installed with mise-en-place):

```sh
corepack enable pnpm
# or
mise exec -- corepack enable pnpm
# or
curl -fsSL https://get.pnpm.io/install.sh | sh -
# or
winget install pnpm.pnpm
```

### Build app

```sh
pnpm i
pnpm build:di           # Generate DI registration files
pnpm build              # Build all packages
pnpm build:app:dir      # Build Electron app directory
# note: on Windows build:app:dir must be ran in elevated mode
```

Run it from the directory:

```sh
pnpm start
```

### Clean build

If you encounter build or runtime issues, try a clean rebuild:

```sh
rm -rf .turbo packages/core/dist ims-scope/dist
pnpm build:di
pnpm build
```

### Bundled binaries

`pnpm build:resources:client` downloads `ims-scope-k8s-proxy`, `kubectl` and
`helm`. Their versions live in the `config` block of `ims-scope/package.json`,
and their exact digests are pinned in `ims-scope/binaries.lock.json`. The build
verifies every download against that lock rather than against a checksum served
by the same host as the artifact, so bumping a version without regenerating the
lock fails the build:

```sh
pnpm update-binaries-lock
```

Regenerating downloads all eighteen artifacts (three tools, three platforms,
two architectures) and verifies each against its publisher's signature — GitHub
build provenance for ims-scope-k8s-proxy, PGP for helm, keyless cosign for
kubectl — before writing the lock. Run `mise install` first so `cosign` is on
`PATH`, and export `GITHUB_TOKEN` to avoid the 60 unauthenticated API calls per
hour that build provenance lookups otherwise share across your whole IP. Pass
`--only <tool>` to refresh a single tool.

### In-app updates

Installs that can replace themselves download and install new releases with
`electron-updater`: the macOS app copied from the DMG, the Linux AppImage and
the Windows NSIS install. By default the update downloads in the background and
installs when the app quits ("Download and install updates automatically" in
Preferences > Application). Every other install (Homebrew, APT, RPM, the macOS
PKG, the Windows MSI or portable executable, a development build) is pointed at
the release page or its package manager instead; `detect-self-update.ts` in
`packages/core/src/features/update-check/main` decides which is which.

On macOS the update is installed by Squirrel.Mac, which accepts it only when it
satisfies the running app's designated code requirement. That requires a
Developer ID signature: an ad-hoc signed build (a release built without the
`CSC_LINK` and `APPLEID` secrets) is matched by its own hash, which no other
build has, so such a build points the user at the release page as well.

The updater reads `latest.yml` (Windows), `latest-mac.yml` and
`latest-linux[-arm64].yml` from the GitHub release. electron-builder writes
them, but the release workflow renames, signs and builds each architecture
separately, so `release.yaml` keeps them correct:

- `ims-scope/build/update-info.cjs` follows each rename and recomputes the
  SHA-512 of every file after signing; electron-updater refuses a download
  whose checksum does not match.
- `publish-update-info` merges the x64 and arm64 halves of `latest.yml` and
  `latest-mac.yml`, amd64 files first (electron-updater matches `x64` in the
  file name and otherwise takes the first file).
- The Windows installers are built from a prepackaged directory, which does
  not get `resources/app-update.yml`, so the workflow writes it.

A release made before this has no update files, so the first version with the
updater has to be installed by hand; from then on, the app updates itself.

### Cross compilation

The official binary packages are built in a native environment, however you can
build an arm64 binary on Linux amd64 or an amd64 binary on macOS arm64.

Because node-pty ships prebuilt binaries for every architecture, no native
recompilation is required — you only need electron-builder to download Electron
for the foreign architecture:

```sh
export DOWNLOAD_ALL_ARCHITECTURES=true
```

Then generate the binary packages for the foreign architecture:

```sh
# Debian/Ubuntu
pnpm build:app AppImage deb --arm64
# MacOS
pnpm build:app dmg pkg --x64
```

## Development Workflow

### Validation before commit

After changing files, especially before commit, run:

```sh
trunk check
# or, if trunk is not installed locally
pnpm trunk:check
```

For main project TypeScript and HTML files, you can run Biome directly:

```sh
biome check
# or, if biome is not installed locally
pnpm biome:check
```

For other file types, use Trunk:

```sh
trunk check
# or, if trunk is not installed locally
pnpm trunk:check
```

### Daily development

For active development with hot module replacement:

```sh
pnpm dev         # Starts the app through electron-vite dev
```

The renderer is served by the Vite dev server (port 9191, overridable with
`IMS_SCOPE_DEV_SERVER_PORT`) through the lens proxy; the main process is
rebuilt on change. If dev mode misbehaves, the packaged-app workflow
`pnpm build && pnpm build:app:dir && pnpm start` always works.

### Inspecting the running dev app from an AI agent (optional)

The `pnpm dev` script launches Electron with `--remoteDebuggingPort 9223`, so
the running app exposes a Chrome DevTools Protocol (CDP) endpoint. An AI coding
agent (Claude Code, Cursor, …) can attach to it to drive and inspect the app —
snapshot the accessibility tree, click, read the DOM, capture screenshots —
which is useful for debugging renderer-side issues that never reach the terminal.

Use a **frame-aware** CDP client. IMS-Scope renders each cluster in a
cross-origin `<clusterId>.renderer.ims-scope.app` iframe, so a tool that only
sees the top document (e.g. `@laststance/electron-mcp-server`) can drive the
catalog/welcome shell but is blind to everything inside a cluster (Nodes,
Workloads, Pods, …). Playwright and Puppeteer traverse cross-origin frames and
reach the cluster views, so prefer one of them:

- [Playwright MCP](https://github.com/microsoft/playwright-mcp) — `@playwright/mcp`, connect with `--cdp-endpoint`
- [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) — connect with `--browser-url`

This is a per-developer, opt-in tool and is intentionally **not** committed to
`.mcp.json` (that would prompt every contributor). Add it to your own local
Claude Code config, pointed at the dev CDP port:

```sh
# Local scope: stored per-project in ~/.claude.json, not shared
claude mcp add playwright --scope local -- npx -y @playwright/mcp@latest --cdp-endpoint http://127.0.0.1:9223
```

Then:

1. Start the app with `pnpm dev` (it must be running before the agent connects).
2. In Claude Code, run `/mcp` to confirm the `playwright` server is connected.
3. Ask the agent to drive the app; to reach a cluster's resources it targets the
   `…renderer.ims-scope.app/…` cluster frame, not just the top page.

Remove it any time with `claude mcp remove playwright --scope local`. Some MCP
servers write runtime artifacts (screenshots, databases, keys) under `logs/` in
the project root, which is git-ignored.

### Running tests

```sh
pnpm test:unit              # Run unit tests
pnpm test:integration       # Run integration tests
```

### When to regenerate DI files

The project uses an explicit dependency injection registration system. Run `pnpm build:di` when:

- Adding new `.injectable.ts` files
- Moving or renaming injectable files
- Changing directory structure
- Seeing DI-related runtime errors

The build process runs this automatically, but you can run it manually to verify changes:

```sh
pnpm build:di
```

### Troubleshooting

**Changes not appearing:**

1. Clear cache: `rm -rf .turbo packages/core/dist ims-scope/dist`
2. Full rebuild: `pnpm build && pnpm build:app:dir`
3. Restart app: `pnpm start`

**Build failures:**

1. Check build errors: `pnpm build`
2. Check linting: `pnpm lint`
3. Verify dependencies: `pnpm install`
4. Check Node.js version matches `.nvmrc`

**Runtime errors:**

- Check dev console (renderer process) or terminal output (main process)
- For DI-related errors, try regenerating: `pnpm build:di`

For more development patterns and troubleshooting, see [AGENTS.md](AGENTS.md).
