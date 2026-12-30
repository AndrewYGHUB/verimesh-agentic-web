---
layout: doc
title: VeriMesh 双向需求追踪矩阵（RTM）
excerpt: VeriMesh 功能与非功能需求（FR-01～FR-10、NFR-01～NFR-06）到架构模块、Schema 与自动化测试用例的双向追踪契约（2026-12-30）
categories: [架构设计]
tags: architecture rtm testing verification web-protocol
---

# VeriMesh 双向需求追踪矩阵（RTM）

> 本文建立 **VeriMesh** 全部功能性需求（`FR-01`～`FR-10`）与非功能性需求（`NFR-01`～`NFR-06`）至实现模块、JSON Schema 及确定性测试用例（`TC-01`～`TC-16`）的双向闭环追踪。
> 正文时间统一为 **北京时间（UTC+8）**；所有测试用例编号与代码路径均采用仓库相对路径。
> **任何需求行均必须同时绑定明确的设计/代码产物与可执行测试用例，严禁出现无测试覆盖的悬空需求或无需求归属的孤立用例。**

---

## 0. 30 秒速查

**结论：本矩阵覆盖全部 10 项功能需求（`FR-01`～`FR-10`）与 6 项非功能需求（`NFR-01`～`NFR-06`），100% 映射至三源实现文件、3 份冻结 Schema 与 16 组自动化验证用例（`TC-01`～`TC-16`）。**

| 追踪维度 | 编号范围 | 数量 | 绑定 Schema / 协议载体 | 闭环状态 |
|---|---|---:|---|---|
| 功能需求（FR） | `FR-01`～`FR-10` | 10 | `signed-quote.schema.json`、`verifiable-receipt.schema.json`、`policy-envelope.schema.json`、OAW MVP 0.3 | 10/10 双向闭合 |
| 非功能需求（NFR） | `NFR-01`～`NFR-06` | 6 | 浏览器一致性校验、响应式约束、零 CDN 与开源纯净边界 | 6/6 双向闭合 |
| 自动化验证用例 | 全量覆盖（`FR-01`～`FR-10`、`NFR-01`～`NFR-06`） | 16 | `node:test` 单元测试、桥接一致性测试、真实无头 Chrome 协议校验 | 16/16 双向闭合 |

★ **变更纪律**：需求增删或契约字段调整必须先同步修订本矩阵、`contracts/architecture-baseline.md` 与对应 `contracts/schemas/*.json`，经复核重新锁定后再进入编码。

---

## 1. 功能性需求双向追踪表（FR-01～FR-10）

| Req ID | 需求摘要 | 设计与代码产物 | 对应验证用例 |
|---|---|---|---|
| `FR-01` | 三源 Open Agentic Web MVP 0.3 清单、Otari 路由与纯数据网络（含 `bridge/agent-manifest.json`） | `sites/*/agent-manifest.json`, `sites/*/*.hocon`, `sites/*/bridge/agent-manifest.json`, `scripts/build-networks.mjs` | `TC-01`（三源静态协议文件全检 `0 FAIL`） |
| `FR-02` | `verimesh-desk` 3 智能体内部职责隔离（`concierge` / `negotiator` / `settlement_executor`） | `sites/verimesh-desk/verimesh_desk.hocon` | `TC-02`（网络 JSON 结构断言：3 唯一智能体与最小权限工具隔离） |
| `FR-03` | 三源跨源发现与 Action Bridge（隐藏 iframe 读桥 + `confirmsInWindow` 弹窗写桥） | `sites/*/links.json`, `sites/*/bridge/agent-manifest.json`, `sites/*/bridge/bridge-actions.js`, `sites/*/bridge/*-window.js` | `TC-03`（全部跨源对伙伴校验与桥接参数一致性测试） |
| `FR-04` | CRUSE 生成式多模态交互界面（`chart` / `table` / `choice` / `form` / `info` / `report`） | `packages/oaw-trust-kit/cruse-builders.js`, `sites/verimesh-desk/site-actions.js` | `TC-04`（`tests/trust-kit.test.mjs` CRUSE 规范化与官方 `cruse.js` 兼容断言） |
| `FR-05` | 浏览器原生 WebCrypto ECDSA P-256 报价与回执签名及防篡改离线验签 | `packages/oaw-trust-kit/crypto-receipt.js`, `contracts/schemas/signed-quote.schema.json`, `contracts/schemas/verifiable-receipt.schema.json` | `TC-05`（`tests/trust-kit.test.mjs` 签发/验签闭环与 1 美分/1 克篡改拒绝测试） |
| `FR-06` | 声明式采买策略守卫（预算/碳排/合规/优选区域/强制审计/价格防漂移） | `packages/oaw-trust-kit/policy-guard.js`, `contracts/schemas/policy-envelope.schema.json` | `TC-06`（`tests/trust-kit.test.mjs` 策略边界放行与拒绝用例） |
| `FR-07` | 全部 `irreversible` 动作 Runtime 强确认、拒绝零变更与加密回执落盘 | `sites/verimesh-desk/site.js`, `sites/nordgrid-compute/bridge/reserve-window.js`, `sites/helios-ecoaudit/bridge/escrow-window.js`, `contracts/schemas/verifiable-receipt.schema.json` | `TC-07`（Chrome 页面校验 `P4 page.asks` + `tests/settlement-and-quotes.test.mjs` 拒绝与漂移测试） |
| `FR-08` | 跨源私有令牌 `sly_data` 逐跳白名单隔离与 `commit_settlement` 哈希绑定 | `sites/verimesh-desk/verimesh_desk.hocon`, `sites/verimesh-desk/site-actions.js`, `sites/*/bridge/*-window.js` | `TC-08`（协议校验 `N11 network.private_context` + 逐跳白名单静态断言） |
| `FR-09` | A2A `.well-known/agent-card.json` 与 NANDA `.well-known/nanda-agent.json` 互操作 | `sites/*/.well-known/agent-card.json`, `sites/*/.well-known/nanda-agent.json`, `packages/oaw-trust-kit/trust-inspector.js` | `TC-09`（`tests/settlement-and-quotes.test.mjs` 三源发现文档 Schema 与指纹一致性测试） |
| `FR-10` | 独立零依赖社区套件 `oaw-trust-kit` 与一键多源生产部署构建器 | `packages/oaw-trust-kit/*`, `scripts/build-deployment.mjs` | `TC-10`（生产部署构建冒烟测试：校验 `_headers` CORS `*`、CSP 与 HTTPS Origin 重写） |

---

## 2. 非功能性需求双向追踪表（NFR-01～NFR-06）

| Req ID | 质量维度与验收边界 | 设计与代码产物 | 对应验证用例 |
|---|---|---|---|
| `NFR-01` | 浏览器自动一致性校验：本地 loopback 三源 `0 FAIL`（仅允许 `S2` 本地 HTTP 预期 WARN）；生产 HTTPS 产物 `0 FAIL、0 WARN` | `tests/conformance-runner.mjs`, `scripts/serve-all.mjs`, `scripts/build-deployment.mjs` | `TC-11`（真实无头 Chrome 逐源运行协议一致性校验器与跨源伙伴校验） |
| `NFR-02` | 公开文件零密钥泄露且 BYOK 密钥仅发往所选 Router（`F1` / `P6`） | `sites/*/agent-manifest.json`, `sites/*/runtime/byok.js` | `TC-12`（协议一致性 `F1 files.secrets` 与 `P6 page.key` 校验） |
| `NFR-03` | 零外部 CDN 请求且无 AI Key 时手工功能 100% 离线可用 | `sites/*/index.html`, `sites/*/styles.css`, `sites/*/js/*` | `TC-13`（静态资源零第三方 CDN 扫描 + 无头浏览器 DOM 交互校验） |
| `NFR-04` | `minmax(0, 1fr)` 与 `min-width: 0` 响应式防撑破（`1440×900` & `390×844` 零横向溢出） | `sites/*/styles.css` | `TC-14`（CSS 静态不变量检测 + 无头 Chrome 视口溢出断言） |
| `NFR-05` | 手工页面、`site-actions.js` 与 `bridge-actions.js` 共享同一确定性业务内核 | `sites/*/js/*`, `sites/*/site-actions.js`, `sites/*/bridge/bridge-actions.js` | `TC-15`（`tests/settlement-and-quotes.test.mjs` 跨路径同源计算一致性测试） |
| `NFR-06` | 纯净开源边界、零控制字节残留与零宿主机路径泄露 | `README.md`, `LICENSE`, `contracts/*`, `packages/*`, `sites/*`, `scripts/*` | `TC-16`（仓库二进制零控制字节扫描与开源纯净边界检查） |

---

## 3. ★★★追踪完整性判据与审计边界

### 核心判据：全量双向闭合且零孤立项

1. 全部 16 项需求（`FR-01`～`FR-10`、`NFR-01`～`NFR-06`）均已绑定至少一个具体代码/Schema 文件及唯一编号的自动化验证用例（`TC-01`～`TC-16`）。
2. 所有测试在本地无头环境可独立重复执行，且本地 loopback 与生产 HTTPS 两种场景的 `S2` 预期状态已显式切分，杜绝口径冲突。

### 审计边界（诚实声明）

- 本矩阵当前处于设计冻结阶段，用例 `TC-01`～`TC-16` 为待实现阶段的强验收目标，写入本表不代表对应代码已完成执行；实际通过证据须在实现完成后由独立验证报告逐项回填。
- `TC-11` 中的 `P2 page.model` 真实外部模型往返依赖外部 BYOK Key，未配置 Key 时须如实记录未覆盖边界。

### 只读追踪核对命令（写入本文不代表本轮再次执行）

```bash
# 只读核对本矩阵 FR/NFR 与 TC 编号数量闭合
node -e 'const t=require("fs").readFileSync("contracts/rtm.md","utf8"); console.log({FR:new Set(t.match(/FR-\d+/g)).size, NFR:new Set(t.match(/NFR-\d+/g)).size, TC:new Set(t.match(/TC-\d+/g)).size});'
```

本文不包含任何真实凭据、API 密钥、私钥、Token 或原始私有日志。
