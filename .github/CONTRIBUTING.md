# 参与贡献 · Contributing

感谢你愿意改进青简！下面是让 PR 顺利合并的最短路径。*English summary at the bottom.*

## 开发环境

- Go ≥ 1.27、Node 22、pnpm（版本见根目录 `package.json` 的 `packageManager`）
- 首次：`make deps`（拉取 `packages/reader/vendor/foliate-js` 子模块并安装依赖）
- 日常：`make dev` 同时启动 Go 服务端（:8080，自动挂载 `examples/library`）和 Vite（:5173）

## 提交前请确认

```bash
make test        # server/ 下 go test ./... + pnpm test
make lint        # golangci-lint（server/.golangci.yml）+ eslint
pnpm build       # 类型检查 + 构建
make build && make e2e   # Playwright 端到端（需 pip install -r e2e/requirements.txt && playwright install chromium）
```

`make e2e` 与 CI 的 E2E 任务相同：`scripts/e2e.sh` 为 `import` / `walkthrough` / `formats` 各启动一个使用空数据目录的服务端，截图、失败时的 Playwright trace 与服务端日志写入 `screenshots/e2e/`。脚本只等待选择器、URL 或请求，不使用固定延时；新增步骤请保持这一点。

- **改了 SQL**（`server/internal/store/queries`）或迁移：运行 `make sqlc` 重新生成 `server/internal/store/sqlcdb` 并一起提交。
- **改了 API**（`server/internal/api`）：运行 `make openapi` 重新生成 `packages/api/openapi.json` 与 TS 类型，并一起提交。CI 会检查两者是否一致。
- **改了界面**：颜色、圆角、字号一律引用 `packages/tokens` 的 CSS 变量，不写死色值（DRD §4）。中文文案放在 `packages/i18n`，并同步英文。
- **改了扫描或元数据解析**：请在 `server/internal/library` / `server/internal/metadata` 补充单元测试，最好附一个能复现问题的最小样本（在测试里生成，不要提交受版权保护的书）。
- **阅读引擎**：业务代码只通过 `@qingjian/reader` 使用 foliate-js，不直接依赖其内部 API。升级子模块时请在 PR 中说明新旧 commit。

## 分支与提交

- `main` 为主干；功能分支走 PR。
- 提交信息遵循 [Conventional Commits](https://www.conventionalcommits.org/zh-hans/)：`feat(server): …`、`fix(web): …`、`docs: …`。
- 一个 PR 只做一件事；UI 改动请附截图（`make e2e` 可生成）。

## 报告问题

- Bug 和功能建议请用 Issue 模板。
- **安全问题请不要公开提 Issue**，见 [SECURITY.md](SECURITY.md)。

## 许可

提交贡献即表示你同意以 [GPL-3.0](../LICENSE) 授权你的代码。

---

**English summary.** Run `make deps` once and `make dev` for development. Before opening a PR, run `make test`, `make lint` and `pnpm build`, and `make build && make e2e` for the Playwright walkthroughs (the same as the CI E2E job; waits on selectors, never on fixed delays). If you change the API, run `make openapi` and commit the regenerated files. Use design-token CSS variables instead of literal colours, put UI strings in `packages/i18n` (Chinese and English), add tests for scanner/metadata changes, and use Conventional Commits. Report security issues privately (see [SECURITY.md](SECURITY.md)). Contributions are licensed under GPL-3.0.
