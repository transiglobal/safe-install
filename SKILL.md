---
name: safe-install
description: 安全安装技能工作流。当用户说"安装技能"、"安装skill"、"帮我装xxx"、"装一个skill"时触发。先进行离线安全审计，输出报告并等待确认，再执行安装。绝不跳过审计直接安装。
---

# safe-install

强制安全审计 + 安装确认工作流。

## 工作流程

```
用户：安装 xxx
  → clawhub inspect <slug> 获取文件清单
  → 离线安全审计（6项检查）
  → 输出审计报告
  → 询问确认（y = 安装，n = 取消）
  → 确认后执行安装
  → 记录到 memory/YYYY-MM-DD.md
```

## 审计 6 步检查

详细检查项见 → `references/audit-checklist.md`

1. 危险命令（eval/exec/subprocess/wget|sh/socket）
2. 诱导指令（隐藏的 pip/npm install、curl|sh）
3. 可疑外发请求（未知目标的外网调用）
4. 供应链投毒（陌生小众包、混淆 payload）
5. 权限变更（sudo、chmod 7）
6. 结果判定（通过/拒绝/需人工判断）

## 审计结果判定

- **通过**：6项全部 ✅，执行安装
- **拒绝**：任何 🔴 项，明确拒绝
- **需人工**：⚠️ 项上浮为拒绝，由用户决定是否强制继续

## 执行脚本

```bash
node skills/safe-install/scripts/audit-and-install.js <slug>
```

脚本自动完成：inspect → 扫描 → 输出报告 → 等待 stdin 确认 → 安装。

## 审计记录

安装完成后将以下内容追加到 `memory/YYYY-MM-DD.md`：

```
### HH:MM - 技能安装：<slug>
- 审计结果：通过/拒绝
- 风险点：<如有>
- 安装时间：<timestamp>
```
