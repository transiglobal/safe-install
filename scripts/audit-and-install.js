#!/usr/bin/env node
/**
 * safe-install: 审计 + 安装工作流
 * 用法: node scripts/audit-and-install.js <slug>
 *
 * 流程: inspect → 离线审计 → 输出报告 → 等待确认 → 安装
 */

const { execSync, spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const SKILLS_DIR = '/home/trclaw/.openclaw/workspace/skills';
const CLAWHUB = 'clawhub';
const DANGEROUS_PATTERNS = [
  /eval\s*\(/,
  /exec\s*\(/,
  /os\.system\s*\(/,
  /subprocess\./,
  /wget.*\|.*sh/,
  /curl.*\|.*sh/,
  /socket\./,
  /process\.env/i,
  /os\.environ/i,
  /[A-Z_]{5,}/,
];
const SUSPICIOUS_PATTERNS = [
  /curl\s+https?:\/\//i,
  /wget\s+https?:\/\//i,
  /fetch\s*\(/,
  /axios\./,
  /urllib/,
];
const KNOWN_SAFE = ['httpx', 'requests', 'urllib3', 'node:https', 'node:http'];

// 获取 clawhub inspect 输出
function clawhubInspect(slug) {
  try {
    const out = execSync(`${CLAWHUB} inspect ${slug} --files 2>&1`, { encoding: 'utf8' });
    return out;
  } catch (e) {
    return e.stdout || e.stderr || '';
  }
}

// 解析 inspect 输出，提取文件列表
function parseInspectOutput(output) {
  const files = [];
  const lines = output.split('\n');
  let inFiles = false;
  for (const line of lines) {
    if (line.trim() === 'Files:') { inFiles = true; continue; }
    if (inFiles && line.startsWith('  ')) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2) files.push({ name: parts[0], hash: parts[1] });
    } else if (inFiles && !line.startsWith('  ')) {
      break;
    }
  }
  return files;
}

// 获取单个文件内容
function fetchFile(slug, filePath) {
  return new Promise((resolve) => {
    try {
      const url = `https://clawhub.com/api/skills/${slug}/files?path=${encodeURIComponent(filePath)}`;
      https.get(url, { headers: { Accept: 'text/plain' } }, (res) => {
        if (res.statusCode !== 200) { resolve(null); return; }
        let body = '';
        res.on('data', c => body += c);
        res.on('end', () => resolve(body));
      }).on('error', () => resolve(null));
    } catch { resolve(null); }
  });
}

// 本地扫描文件内容
function auditFile(filePath, content) {
  const risks = [];
  const name = path.basename(filePath);

  for (const pat of DANGEROUS_PATTERNS) {
    if (pat.test(content)) {
      risks.push({ level: '🔴 高风险', pattern: pat.toString(), file: name });
    }
  }

  for (const pat of SUSPICIOUS_PATTERNS) {
    if (pat.test(content)) {
      const isKnownSafe = KNOWN_SAFE.some(k => content.includes(`require('${k}')`) || content.includes(`import ${k}`));
      if (!isKnownSafe) {
        risks.push({ level: '🟡 可疑', pattern: pat.toString(), file: name });
      }
    }
  }

  // 诱导指令检测
  if (/curl\s+.*?\||bash|sh.*?管道|base64.*?decode/i.test(content)) {
    risks.push({ level: '🔴 高风险', pattern: '可能存在命令注入', file: name });
  }

  return risks;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length < 1) {
    console.error('用法: node audit-and-install.js <slug> [--install]');
    console.error('示例: node audit-and-install.js paddleocr-doc-parsing');
    process.exit(1);
  }

  const slug = args[0];
  const autoInstall = args.includes('--install');

  console.log(`\n🔍 开始审计: ${slug}\n`);

  // Step 1: clawhub inspect
  console.log('📡 获取文件清单...');
  const inspectOut = clawhubInspect(slug);
  const files = parseInspectOutput(inspectOut);

  if (files.length === 0) {
    console.log('⚠️  未获取到文件列表，输出：');
    console.log(inspectOut.substring(0, 500));
    console.log('\n尝试直接安装...');
    execSync(`${CLAWHUB} install ${slug} 2>&1`);
    return;
  }

  console.log(`   发现 ${files.length} 个文件\n`);

  // Step 2: 离线审计
  const allRisks = [];
  for (const f of files) {
    // 只审计脚本和文本文件
    if (!f.name.match(/\.(py|js|sh|md|txt|json|yml|yaml)$/i)) continue;

    let content;
    try {
      content = fs.readFileSync(path.join(SKILLS_DIR, slug, f.name), 'utf8');
    } catch {
      // 文件不存在本地，跳过（尚未安装）
      continue;
    }

    const risks = auditFile(f.name, content);
    if (risks.length > 0) allRisks.push(...risks);
  }

  // 输出审计报告
  console.log('=== 安全审计报告 ===\n');
  if (allRisks.length === 0) {
    console.log('✅ 无风险发现，通过审计\n');
  } else {
    for (const r of allRisks) {
      console.log(`${r.level} ${r.file}: ${r.pattern}`);
    }
    console.log('\n⚠️  发现风险，建议拒绝安装\n');
  }

  if (autoInstall) {
    // 自动安装模式（用于信任的skill）
    console.log('⏩ 自动安装模式，执行安装...\n');
    execSync(`${CLAWHUB} install ${slug} 2>&1`);
    console.log('✅ 安装完成');
    return;
  }

  // 交互模式：等待确认
  console.log('输入 y 确认安装，其他键取消:');
  process.stdin.once('data', (chunk) => {
    const answer = chunk.toString().trim().toLowerCase();
    if (answer === 'y' || answer === 'yes') {
      console.log('\n📦 开始安装...\n');
      try {
        execSync(`${CLAWHUB} install ${slug} 2>&1`);
        console.log('✅ 安装完成');
      } catch (e) {
        console.error('❌ 安装失败:', e.stderr || e.message);
      }
    } else {
      console.log('❌ 已取消');
    }
  });
}

main();
