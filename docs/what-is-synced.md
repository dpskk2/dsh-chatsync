# What exactly ChatSync syncs

ChatSync is not a backup of the whole computer and not a copy of the whole DSH data directory. It transfers only the categories below, and only when the corresponding switch is on.

## At a glance

| Category                | What is included                                                                    | Default |
| ----------------------- | ----------------------------------------------------------------------------------- | ------- |
| Conversations           | Session logs, the project/archive registry, the session-list cache and sync ledgers | On      |
| Chat attachments        | Images and files uploaded in conversations                                          | On      |
| Settings                | DSH settings, Cordis patch files and ChatSync's own sync preferences                | On      |
| Instructions and skills | The global `AGENTS.md` and `skills/` folder in the DSH data directory               | Off     |
| Project files           | Files in registered project folders, one branch per project                         | On      |

Each category is selected separately. Turning a category off stops both upload and download for it; it does not delete what is already in the sync repository.

## Conversations

ChatSync takes every session log under the DSH data directory:

- `sessions/**` — all session logs, including **archived** conversations, conversations not assigned to a project, and conversations DSH currently does not show;
- `storages/workspace.json` — the project registry, including `archivedSessionIds` and `pinnedSessionIds`;
- `storages/session_projcache/**` — the session-list cache;
- `storages/sync-meta/sessions/**` — merge and removal records for sessions.

Archive is a flag in the project registry, not a separate folder. Because the registry and the log both travel, the other computer receives both the conversation and its archived state.

There is no "skip archived" switch. A session is excluded only when it is explicitly removed from sync or when a file is not safe to transfer (for example a lock or temporary file). See [How to exclude something](#how-to-exclude-something).

The first sync has no per-session picker: the **Conversations** category is all-or-nothing and uploads every non-removed session as a snapshot. Per-session removal becomes available after the repository is connected. If a session must never be uploaded, prepare its removal record before the first sync (advanced) or leave conversations out of the first sync.

## Chat attachments

Everything under `attachments/**` is treated as chat attachments. This is where DSH stores images and files uploaded in conversations. Attachments are a separate switch, so it is possible to sync conversations without their attachments.

## Settings

The following files are shared:

- `settings.yaml`;
- `cordis.patch.yml` in the DSH data directory;
- `cordis.patch.yml` for each profile (`profiles/<profile>/cordis.patch.yml`);
- `dsh-sync.json`, but only ordinary sync preferences — not the repository address, branch, proxy or local paths;
- merge ledgers describing the settings files.

Before transfer, settings are projected:

- fields whose names look local or secret (`apiKey`, `token`, `password`, `secret`, `proxy`, `home`, `workspaceBase`, and similar) stay on the source computer;
- `dsh-sync.json` exposes only a whitelist of ordinary preferences;
- invalid or unsupported YAML/JSON stops settings sync instead of guessing.

This is field-name based protection, not a guarantee that every possible secret in every plugin configuration is detected. The privacy scan before upload reports suspicious content, but it does not block the upload automatically.

## Instructions and skills (optional)

When enabled, ChatSync shares the global `AGENTS.md` and `skills/` folder from the DSH data directory. This is separate from project files. Project-level `AGENTS.md` or `skills/` inside a project folder travel with that project's files if they are not ignored.

## Project files (optional)

Project files are synced only when **Project files** is enabled. ChatSync reads the project registry and syncs every registered project that has a local path, not only the project currently open. The DSH data directory itself is never treated as a project.

For each project:

- the project folder is exported to an isolated shadow repository;
- the project's own `.gitignore` rules and the configured extra exclusions are respected;
- `.git`, nested Git repositories, `node_modules`, `.pnpm-store`, `.npm-cache`, `.chatsync-backups`, symlinks and OS junk files are not transferred;
- files are stored on a separate branch `ws/<workspaceId>` in the same sync repository.

You can choose which projects sync. Open **Sync settings → Project file locations**, uncheck a project to keep its folder local, or use **Select all** / **Uncheck all**. New registered projects are included automatically unless you uncheck them. This selection is stored per computer in `dsh-sync.json` and is not shared with other computers.

If a project path does not exist on another computer, that computer can map the project to a different local folder. Until it does, project files cannot be applied there.

## What is never synced

- credentials: `.credentials.yaml`, `.anonymous-user-id` and similar files;
- API keys, tokens, passwords, proxies and local path settings;
- caches, logs, temporary files and locks;
- Electron/runtime folders, `dsh-runtimes/`, `llm-deepseek/`;
- plugin install manifests and lock files (`profiles/<profile>/package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`);
- `node_modules`, package-manager caches, nested `.git` repositories and symlinks;
- `.chatsync-local/`, `workspace-repos/` and recovery originals;
- files above the hosting limit (for GitHub, a new file above 100 MB stays local and is listed in sync details).

Unsent drafts, window size, browser view state and login state do not travel between computers.

## Where the data goes

ChatSync uses a **private Git repository**, not a DSH cloud service.

### Default GitHub repository

With no explicit `remote` and `autoRepo: true`, ChatSync uses the GitHub account available to GitHub CLI (`gh`) and creates or reuses:

```text
https://github.com/<account>/dsh-sync.git
```

The repository is created as private. An existing `dsh-sync` repository is reused only after its private visibility is confirmed. The name can be changed with `repoName`, and the owner with `repoOwner`.

### Existing repository

You can enter any private Git repository over HTTPS or SSH: GitHub, Gitee, GitLab, Codeberg or another host. The address must not contain a token or password. GitHub privacy is checked through the GitHub API; other hosts are probed with an anonymous read. If privacy cannot be confirmed, sync stops instead of uploading.

The sync branch is `main` by default and can be changed with `branch`.

### What the repository contains

The main branch mirrors the chosen parts of the DSH data directory:

```text
sessions/...
attachments/...
settings.yaml
cordis.patch.yml
profiles/<profile>/cordis.patch.yml
storages/workspace.json
storages/session_projcache/...
storages/sync-meta/...
AGENTS.md              # only when instructions sync is on
skills/...             # only when instructions sync is on
```

Project files are not mixed into the main branch. Each project uses its own `ws/<workspaceId>` branch. Conflict backups and history archives may add `backup/...` or `archive/sync-history/...` branches.

### Local copies and the live data directory

Git operations never run directly on the live DSH data tree. ChatSync uses isolated copies:

- main sync copy: `~/.dsh/.chatsync-local/main-views/<hash>/tree`;
- project export copy: `~/.dsh/.chatsync-local/project-views/<hash>/tree`;
- project Git metadata: `~/.dsh/workspace-repos/<workspaceId>.git`.

The hash is derived from the remote address and branch, so changing either creates a separate copy. Session data is applied through the DSH host API; project files are applied through the project shadow repository.

## First setup has no separate Save button

The first setup is a three-step wizard. Each step saves its own part and moves on:

1. **Repository.** Choose **Use a GitHub repository**, or enter a private repository address and choose **Verify and continue**. This validates the connection; the repository address is not written to `dsh-sync.json` yet.
2. **Content.** Select the categories and choose **Continue**. This saves the content scope.
3. **First sync.** Choose **Sync now**. This is the action that creates or connects the private repository, writes the `remote` setting and uploads the first snapshot. Only after this succeeds does the normal Sync page appear, with **Manage storage**, backups and diagnostics.

There is no separate "Save" button by design. If the final **Sync now** button is disabled or the first sync fails, return to step 1 and choose the repository again, then repeat steps 2 and 3.

## How to exclude something

> **Prerequisite:** the storage page is shown only after a sync repository is connected. On a fresh install the Sync page is the three-step first setup; connect a repository first. Until then only the connection form and the content-scope switches are available.

### One or more conversations

This is the **Remove from sync** action in the storage page:

1. Open **Sync** from the sidebar, or **Settings → Sync**.
2. Find the section **Sync repository and local storage (experimental)** and choose **Manage storage**.
3. In the row **Synced conversations**, choose **Details**.
4. Select conversations in any group: **Visible in DSH**, **Archived**, or **Not visible in DSH**. A group checkbox selects the whole group.
5. Choose **Remove from sync…**, review the list, then confirm with **Remove from sync**.

What it does:

- writes a shared removal record (`storages/sync-meta/sessions/removed.json`) so every computer stops uploading and downloading that conversation;
- on the next sync, removes the conversation files and its project/archive registration from the shared copy;
- **does not delete** the conversation from DSH or from any computer's local disk. Local copies stay where they are.

There is no supported "undo" button in the current UI. Removal is meant as a permanent opt-out for that session identity. A newly created conversation with a different session id is a new conversation and will sync normally.

### A whole category

In **Settings → Sync → Sync settings**, clear the switch for the category:

- **Conversations** — no session logs, registry or session cache;
- **Chat attachments** — no attachment files;
- **Settings** — no settings or Cordis patches;
- **Instructions and skills** — no global `AGENTS.md` or `skills/`;
- **Project files** — no project folder content.

This stops both directions. It does not delete existing remote content; use the storage page if you also want to remove files or sessions from the repository.

### One project only

Open **Sync settings → Project file locations** and uncheck the project. It stays on this computer and is not uploaded. To stop all project-folder sync, turn **Project files** off instead.

There is no “sync this project on one computer but not another” shared setting: the selection is local to each computer.

## Related documentation

- [Sync content (Chinese, detailed merge rules)](sync-content.md)
- [Configuration](configuration.md)
- [Local storage](local-storage.md)
- [Localization guide](i18n.md)
