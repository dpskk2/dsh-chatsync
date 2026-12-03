# 文档入口

| 类别 | 入口 | 用途 |
| --- | --- | --- |
| 使用与配置 | [快速开始](getting-started.md)、[配置参考](configuration.md)、[同步内容](sync-content.md)、[逐项说明（英文）](what-is-synced.md)、[Русская версия](what-is-synced.ru.md)、[文件说明](dsh-file-catalog.md)、[历史数据修复](data-repair-0.20.1.md)、[本机备份](local-storage.md) | 当前使用说明，随安装包提供 |
| 版本验证 | [本版验证记录](release-0.21.4-validation.md) | 安装包附带当前版本的验证记录；更早版本见更新日志中指向对应标签的链接 |
| 开发维护 | [智能体维护约定](https://github.com/dpskk2/dsh-chatsync/blob/main/AGENTS.md)、[贡献指南](https://github.com/dpskk2/dsh-chatsync/blob/main/CONTRIBUTING.md)、[脚本说明](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/scripts.md)、[目录说明](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/project-layout.md)、[架构说明](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/architecture.md)、[界面文案与语言](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/i18n.md) | 分别说明工作原则与验收分工、操作命令、脚本前提、目录、实现和词条维护；按任务查阅，不装入运行包 |
| 发版安全 | [检查清单](https://github.com/dpskk2/dsh-chatsync/blob/main/docs/release-safety-checklist.md)、release-evidence/<版本>/ | 仅在正式定版与发布时执行，保留脱敏证据和发布决定，不装入运行包 |
| 开发过程记录 | [docs/history/](https://github.com/dpskk2/dsh-chatsync/tree/main/docs/history) 中带日期的界面、启动、修复记录 | 仅保留在源码仓库，按各自日期与构建解读 |

已经完成的功能选择清单、旧消融实验、旧评审、投稿草稿和早期 0.12.x 验证记录已从当前源码移除，可通过 Git 历史追溯。维护用测试、宿主检查和演示脚本仍有用途，保留在源码仓库；文件长期未修改不表示无用。

安装包内容由 package.json 的 files 控制，运行 node scripts/check-package-contents.mjs 检查实际文件列表、运行入口和随包文档的相对链接。完整源码 ZIP 仍包含对应标签下全部受版本控制文件，方便复核和开发。
