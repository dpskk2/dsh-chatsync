# ChatSync

**English** | [Русский](README.ru.md) | [中文](README.zh.md)

ChatSync is a multi-device sync plugin for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). Sync your conversations, attachments, project groups and folders to another computer, then continue in the same project.

The plugin interface follows the DSH language setting: English, Russian or Chinese.

Your data lives in your own private Git repository: use the default GitHub repository, or connect an existing private repository on Gitee, GitLab and other hosts.

[![npm version](https://img.shields.io/npm/v/chatsync?color=4d6bfe)](https://www.npmjs.com/package/chatsync)
[![MIT license](https://img.shields.io/badge/license-MIT-59616e)](https://github.com/dpskk2/dsh-chatsync/blob/main/LICENSE)

## Install and first sync

Requires **DSH 0.2.0-rc.1 or newer** and **Git**. Supports DSH Web and the Windows and macOS desktop apps. A GitHub repository also needs GitHub CLI.

1. **Install.** In DSH open **Plugins → Add plugin**, search for `chatsync`, install, then reopen DSH. Existing `@dpskk2/dsh-chatsync` installations can update under the original package name.
2. **Connect and sync.** Open **Sync** from the sidebar, connect a private repository as prompted, choose what to sync and select **Sync now**.
3. **Switch computers.** Install ChatSync on the other computer, connect the same repository and sync to retrieve the content. Project folder locations can be adjusted in **Sync settings**.

[Install and migration guide](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/getting-started.md) · [Versions and downloads](https://github.com/dpskk2/dsh-chatsync/releases/latest)

## What can be synced

| Content | Sync scope |
| --- | --- |
| Conversations and chat attachments | Conversation history, project assignment, images and files uploaded in chats |
| Settings | Shareable model, interface and plugin preferences |
| Project files | Documents, code and other files in project folders, with a per-computer save location and project selection |
| Instructions and skills (experimental) | Optionally sync the global `AGENTS.md` and `skills/` folder |

Each kind can be selected separately. Model keys, proxies and local path settings stay on each computer. When Windows and macOS share a repository, the original working folder of a conversation may affect opening or continuing it. [What exactly is synced](docs/what-is-synced.md) · [Full sync scope (Chinese)](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/sync-content.md) · [Cross-system migration](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/getting-started.md#4-换台电脑接着使用)

## Everyday use

- **Manual or automatic sync.** Select **Sync now** at any time. In **Plugins**, open the installed **Sync** details to switch automatic sync and the sidebar entry on or off. Startup and exit sync are configured separately in **Sync settings**.
- **Handle conversation conflicts.** When two computers both add messages to one conversation, compare the versions side by side, keep both, or keep the current one. A saved conversation is written by DSH with its project assignment checked; retry if project registration fails. Discarded versions remain under **Historical conflict backups**.
- **Review storage and recovery.** Open **Manage storage** to see the sync repository, local storage and originals kept before sync.

[Configuration and recovery](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/configuration.md) · [Local storage](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/local-storage.md) · [Localization guide](docs/i18n.md) · [Report an issue](https://github.com/dpskk2/dsh-chatsync/issues)
