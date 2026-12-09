# 安全策略 · Security Policy

## 支持的版本

| 版本 | 是否提供安全修复 |
|---|---|
| 0.1.x（最新发布） | ✅ |
| 更早的预览构建 | ❌ |

## 报告漏洞

**请不要通过公开 Issue 报告安全问题。**

请使用 GitHub 的私密漏洞报告：<https://github.com/bishuan/Qingjian/security/advisories/new>。请尽量包含：

- 受影响的版本 / commit 与部署方式（Docker、二进制）；
- 复现步骤或概念验证；
- 你判断的影响范围。

我们会在 **3 个工作日内**确认收到，并在评估后告知修复计划。修复发布前请勿公开细节；发布后会在公告中致谢（如你愿意）。

## 范围与设计说明

青简是自托管软件，以下是我们特别关注的面：

- 认证：argon2id 口令哈希；会话令牌为随机不透明值，数据库只保存其 SHA-256；登录接口按 IP + 用户名限流。
- 书库：所有文件路径在服务端规范化并校验位于书库目录内（含符号链接解析），防止路径穿越；建议以只读方式挂载书库。
- 书籍内容：EPUB 在 iframe 中渲染，页面 CSP 只允许同源脚本，书内文档另注入 `script-src 'none'`，书内脚本一律不执行。
- 依赖：CI 中运行 `govulncheck`；JS 依赖请用 `pnpm audit` 检查。
- 部署：请把服务放在 HTTPS 反向代理之后，并设置 `QJ_SECURE_COOKIES=true`。

---

**English.** Please report vulnerabilities privately via GitHub Security Advisories (link above), not in public issues. We acknowledge reports within 3 business days.
