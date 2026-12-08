# Decisions

1. **Web-first, Obsidian-optional**：网页是主要入口；Vault 是开放 Markdown，Obsidian/其他编辑器可选，避免产品被单一编辑器锁定。
2. **Vault as source of truth**：业务事实保存在 Markdown/本地系统记录；React、API response、backup、Git history 都不是实时事实源。
3. **Public code / private data separation**：公开仓库只含代码、空模板、文档和合成数据；Vault 备份使用用户自己的私有 GitHub 仓库。
4. **Human confirmation owns memory**：AI 只能提出 candidate；正式确认、拒绝、遗忘、替代与发布是本地用户操作。
5. **Four-level access policy**：`allowed` 可返回正文；`summary-only` 只返回显式摘要；`local-only` 和 `denied` 不经 MCP 返回；缺失/非法默认 denied。
6. **Server-enforced least privilege**：客户端 scope、token、状态和 access policy 都在 Core/MCP 服务端执行，UI 不是安全边界。
7. **Vault identity fail closed**：MCP 配置的 `PROFILE_VAULT_ID` 与当前 Vault 不一致即拒绝访问，防止多 Vault 串线。
8. **Growth stays local-only**：不增加 growth/monthly/privacy MCP scope；不自动推断等级、诊断或成长分数。
9. **Local-first security audit**：审计链在 Vault 内防篡改并在完整性失败时阻断受保护操作；暂不依赖外部透明度服务。
10. **Explicit provider authorization**：Provider 调用需 provider/scope 授权、精确 payload 预览、逐次决定和本地审计；无授权不联网。
11. **Conflict-safe writes and recovery**：正式写入使用锁、revision、原子替换/事务；恢复前创建安全备份，不静默合并或覆盖。
12. **Windows without Electron/Tauri**：保持 Python/FastAPI + 静态 React + 本地 launcher/installer，降低桌面运行时复杂度。`desktop_shell.py` 按 pywebview/WebView2 → Edge `--app` → 系统浏览器三级降级；窗口不可用只影响外壳，不影响本地服务与数据。
13. **Windows secrets use one explicit ACL module**：`os.chmod` 在 Windows 不建立 DACL；`core/win_acl.py` 是唯一入口，用 Win32 `SetFileSecurityW` 一次性写入仅当前用户、SYSTEM、Administrators 的受保护 DACL（目录带 `OICI` 继承），并拒绝跟随 symlink/junction/reparse point。既有文件 DACL 被破坏时只修权限、不轮换 `binding.key`，否则会破坏受管备份绑定。热路径（`app_data_root`、runtime 目录）只验证根目录；`ensure_private_tree` 在启动时对 app-owned 目录树整树重保护。不再保留并行的 `core/windows_security.py`。
14. **Navigation exposes domains, not modules**：一级导航只呈现产品域（概览、记忆、档案、复盘、成长、数据、连接、隐私、设置），子能力留在 hub tabs 中并保持可直接寻址；概念关系用常驻概念地图解释，而不是把内部架构铺进导航。
