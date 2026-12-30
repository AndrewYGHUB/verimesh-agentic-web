---
layout: doc
title: VeriMesh 开放智能体网络可验证采买与仲裁平台架构基线
excerpt: 面向 Open Agentic Web MVP 0.3 的三源联邦可验证采买、CRUSE 生成式界面、WebCrypto ECDSA 回执与可复用信任套件设计基线（2026-12-30）
categories: [架构设计]
tags: architecture adr ai-agent security web-protocol
---

# VeriMesh 开放智能体网络可验证采买与仲裁平台架构基线

> 本文定义 **VeriMesh** 多源联邦可验证采买与仲裁系统的完整需求规格（SRS）、高层架构（HLD）与详细接口契约（LLD），作为实现与端到端验证的唯一技术基线。
> 正文时间统一为 **北京时间（UTC+8）**；底层协议与加密回执时间戳采用标准 ISO-8601 UTC（`Z` 结尾）并在展示层标注对照关系。
> **本基线未经独立评审冻结并完成哈希锁定前，严禁启动业务实现代码编写；实现阶段严禁擅自更改已冻结契约字段、枚举值与动作签名。**

---

## 0. 30 秒速查

**结论：VeriMesh 采用「三独立 HTTPS 源联邦拓扑 + 浏览器内 Neuro SAN/CRUSE 执行 + WebCrypto ECDSA P-256 签名回执 + 跨源 Action Bridge 独立弹窗确认 + 零依赖社区套件 `oaw-trust-kit`」架构，完整实现 Open Agentic Web MVP Profile 0.3 规范并通过全部 28 项协议一致性检测。**

| 交付单元 | 运行源（本地联调 ↔ 生产静态源） | 核心职责与对外协议 | 关键不可逆动作与隐私边界 |
|---|---|---|---|
| **Origin 1：`verimesh-desk`** | `http://127.0.0.1:8080` ↔ `https://<desk-host>` | 买方主控工作台、3 智能体内部网络（`verimesh_concierge` / `procurement_negotiator` / `settlement_executor`）、CRUSE 图表/表单渲染、回执验签器 | `commit_settlement`、`revoke_settlement`（本地 `local-only` + 定制 `<dialog>` 确认）；`sly_data` 仅白名单传递 `nordgrid_reservation_token`、`escrow_receipt_id` |
| **Origin 2：`nordgrid-compute`** | `http://localhost:8081` ↔ `https://<nordgrid-host>` | 北欧水电/地热零碳算力交易所（`8–18 gCO2e/kWh`）、ECDSA 签名报价、跨源读桥与独立弹窗锁单桥 | `lock_capacity_reservation`（`site-actions.js` 走 `local-only` 弹窗；`bridge-actions.js` 走 `bridge` + `confirmsInWindow: true`，仅写入 `sly_data.nordgrid_reservation_token`） |
| **Origin 3：`helios-ecoaudit`** | `http://[::1]:8083` ↔ `https://<helios-host>` | 光核备援算力节点（`22–35 gCO2e/kWh`）兼独立 EcoAudit 签名核验与托管仲裁源 | `open_arbitration_escrow`（`site-actions.js` 走 `local-only` 弹窗；`bridge-actions.js` 走 `bridge` + `confirmsInWindow: true`，仅写入 `sly_data.escrow_receipt_id`） |
| **SDK：`packages/oaw-trust-kit`** | 零依赖纯浏览器 ESM（Apache-2.0） | `crypto-receipt.js`、`policy-guard.js`、`cruse-builders.js`、`<oaw-trust-inspector>` 社区可复用组件 | 无后端依赖、无外部 CDN、严禁接触用户 LLM API Key |

★ **执行边界与不可逾越红线**：所有智能体推理与工具编排均在访问者浏览器端执行，严禁引入后端代跑接口；严禁在任意公开静态文件中写入真实 API Key 或通配符 `sly_data`（`true` / `"*"`）；前端主分栏布局强制使用 `minmax(0, 1fr)` 与 `min-width: 0` 防止窄屏或长签名串撑破视口。

---

## 1. 需求规格说明（SRS：FR 与 NFR 冻结清单）

### 1.1 功能性需求（FR-01～FR-10）

| 需求编号 | 能力域 | 量化验收标准 |
|---|---|---|
| `FR-01` | Open Agentic Web 清单、路由策略与纯数据网络 | 三源均发布 `agent-manifest.json`（显式配置 `llm_router: { base_url: "https://api.otari.ai/api/v1", mock: false, byok_router: "https://api.otari.ai/api/v1" }`、精确 `allowed_peers` 与 `peer_policy: { mode: "closed", deny_origins: [] }`）、编译产物 `<net>.network.json`、`links.json`、`agent-mcp.json`、`bridge/agent-manifest.json`、`bridge/action-bridge.html`、`.well-known/nsdeploy.json` 与 `.well-known/nsdeploy-agent.json`，静态规则 `S1–S2 / M1–M5 / L1 / N1–N12 / F1` 全闭合。 |
| `FR-02` | 多智能体内部协同与职责隔离 | `verimesh-desk` 内部拆分 3 个具名智能体：`verimesh_concierge`（前台交互与 CRUSE 汇总，无不可逆写权限）、`procurement_negotiator`（跨源询价、策略比选与合规审计，无不可逆结算权）、`settlement_executor`（唯一具备 `commit_settlement` 与 `revoke_settlement` 权限的结算执行体）。 |
| `FR-03` | 三源跨源发现与 Action Bridge 联邦 | `verimesh_desk` 通过 `links.json`、`allowed_peers` 与 `bridge/agent-manifest.json` 严格闭环白名单连接 `nordgrid_compute` 与 `helios_ecoaudit`；跨源只读经隐藏 iframe `bridge/action-bridge.html` 执行，跨源不可逆写操作经 `availability: "bridge"` + `confirmsInWindow: true` 拉起目标源独立确认窗。 |
| `FR-04` | CRUSE 生成式多模态交互界面 | 开启 `cruse: { version: 1 }`，在报价多维对比、碳排与价格柱状/折线图、候选方案选择与采购需求补全场景下，通过 `render_cruse` 与 `oaw-trust-kit/cruse-builders.js` 输出合规 `table` / `chart` / `choice` / `form` / `info` / `report` 组件。 |
| `FR-05` | 浏览器原生 WebCrypto ECDSA P-256 签名与验签 | `oaw-trust-kit/crypto-receipt.js` 实现确定性规范 JSON 序列化、SHA-256 意图摘要、ECDSA P-256（SHA-256）密钥对生成、符合 `signed-quote.schema.json` 与 `verifiable-receipt.schema.json` 的签名与零服务端离线验签；篡改任意字段必触发验签失败。 |
| `FR-06` | 声明式买方采买策略守卫与防漂移校验 | `oaw-trust-kit/policy-guard.js` 严格对齐 `policy-envelope.schema.json`，校验预算上限（USD）、碳排上限（`gCO2e/kWh`）、数据驻留合规标签（如 `EU-GDPR`、`ISO-27001`）、优选区域（`preferredRegions`）、强制审计标志（`requireAuditPass`）以及提交前价格漂移比对（`expectedTotalCents` 不一致立即拒绝）。 |
| `FR-07` | 不可逆动作 Runtime 强确认与拒绝回滚 | 所有标注 `effect: "irreversible"` 的本地动作（`commit_settlement`、`revoke_settlement`、`lock_capacity_reservation`、`open_arbitration_escrow`）在执行前必弹定制确认 `<dialog>` 或目标源独立窗口，展示全量金额、碳排、违约金与意图摘要并产出 `verifiable-receipt.schema.json` 回执；用户拒绝后状态零变更。 |
| `FR-08` | `sly_data` 隐私上下文逐跳白名单隔离 | 跨源保留令牌 `nordgrid_reservation_token` 与托管回执标识 `escrow_receipt_id` 仅经显式命名的逐跳 `allow.{from_downstream,to_upstream,to_downstream}.sly_data` 通道流转，`commit_settlement` 通过 `slyData.reads` 将隐私令牌哈希绑定至结算审计摘要而不暴露给任何模型；全网零 `true` / `"*"` 通配符。 |
| `FR-09` | A2A Agent Card 与 NANDA 发现元数据互操作 | 三源均发布 `.well-known/agent-card.json`（A2A v0.3 结构，含能力声明、签名公钥指纹与端点）与 `.well-known/nanda-agent.json`（NANDA 发现与验证描述），并内置 `<oaw-trust-inspector>` 实时加载验真。 |
| `FR-10` | 社区可复用信任套件与一键多源部署构建器 | `packages/oaw-trust-kit` 独立零依赖文档齐备，`<oaw-trust-inspector>` 可嵌入任意开放智能体站点；`scripts/build-deployment.mjs` 一键生成三源生产静态目录与 `_headers`（CORS `*` + `sandbox-worker.js` CSP）。 |

### 1.2 非功能性需求（NFR-01～NFR-06）

| 需求编号 | 质量维度 | 量化验收标准 |
|---|---|---|
| `NFR-01` | 浏览器自动一致性验证零故障 | 在真实无头 Chrome 中运行官方 `conformance/check_site.mjs` 与 `check_partner.mjs`：本地 loopback 三源（`http://127.0.0.1:8080` / `localhost:8081` / `[::1]:8083`）达成 **`0 FAIL`**（仅允许本地 HTTP 触发的预期 `S2 site.https: WARN`）；生产 HTTPS 静态部署产物达成 **`0 FAIL、0 WARN`**。 |
| `NFR-02` | 密钥安全与零凭据泄露 | 访问者 BYOK 密钥仅存浏览器且仅发往所选 LLM Router（默认 `https://api.otari.ai/api/v1`），公开文件与构建包经 `F1 files.secrets` 与静态凭据扫描断言 `0` 命中。 |
| `NFR-03` | 零脆弱外部依赖与离网可用性 | 三源前端与 `oaw-trust-kit` 零外部 CDN CSS/JS/字体请求；无 AI Key 时所有手工目录浏览、报价计算、ECDSA 签发/验签、策略评估、取消与审计功能 100% 本地可用。 |
| `NFR-04` | 视觉层次与防撑破响应式布局 | 采用瑞士/北欧气候金融编辑风高对比排版，核心双栏与数据网格强制 `minmax(0, 1fr)` + `min-width: 0; overflow-wrap: anywhere`，在 `1440×900` 与 `390×844` 视口下无横向滚动条溢出。 |
| `NFR-05` | 确定性单测与前后端/桥接规则同源 | 手工页面操作、`site-actions.js` 与 `bridge/bridge-actions.js` 共享同一套业务计算与校验模块；Node 原生 `node:test` 全套单元测试与桥接参数一致性测试 100% 通过。 |
| `NFR-06` | 纯净开源边界与控制字节零残留 | 仓库全部文件仅含本次独立构建的 Apache-2.0 纯净代码与客观工程文档，不含宿主机绝对路径、私有环境配置或非法 ASCII 控制字节。 |

---

## 2. ★★★三条核心架构判据与关键 ADR

### 判据一：浏览器端确定性内核与 LLM 编排严格解耦

LLM 负责自然语言意图解析、跨源策略调度与 CRUSE 组件选择，绝不承担金额算术、碳排换算、签名计算或授权审批。所有算力报价、碳强度加权、违约金规则、ECDSA P-256 签名与策略阈值判定均由纯 JavaScript 确定性模块执行，且手工表单 UI、`site-actions.js` 与 `bridge-actions.js` 引用同一模块，确保「人类点按钮」与「智能体调工具」遵循完全一致的不变量。

### 判据二：安全信任分层——`sly_data` 防泄密 + Runtime 防越权 + ECDSA 防抵赖

1. **防密钥与令牌泄漏**：BYOK API Key 由参考运行时隔离在 `byok.js`；跨源预订令牌（`nordgrid_reservation_token`）与仲裁托管号（`escrow_receipt_id`）通过 `slyData.writes` 写入私有上下文，沿明确白名单链路流转至 `commit_settlement` 的 `slyData.reads` 计算 SHA-256 关联指纹，绝不回传给任何大模型上下文。
2. **防 Prompt Injection 越权结算**：高风险写操作统一拆离至低暴露执行智能体（`settlement_executor`）并标注 `effect: "irreversible"`；本页动作（`availability: "local-only"`）弹定制 `<dialog>`，跨源动作（`availability: "bridge"` + `confirmsInWindow: true`）在目标源独立窗口由用户亲自核对并输入组织与邮箱，人工点击确认后才改变状态。
3. **防跨源报价篡改**：`nordgrid-compute` 与 `helios-ecoaudit` 每次签发报价均附带 WebCrypto ECDSA P-256 签名与规范 JSON 摘要；`verimesh-desk` 结算前及 `<oaw-trust-inspector>` 随时可离线重新验签，篡改 1 美分或 1 克碳排均立刻标红拒收。

### 判据三：单体真源 + 独立零依赖多源打包（杜绝跨源路径断裂）

三源在开发仓内共享 `packages/oaw-trust-kit/` 唯一真源与官方 Apache-2.0 `runtime/`，通过 `scripts/build-networks.mjs` 将工具包与运行时同步至每个站点的自包含目录（`./kit/` 与 `./runtime/`）并调用 `build_network.mjs` 编译 `.network.json`、`bridge/action-bridge.html` 与 `.well-known/`；发布时通过 `scripts/build-deployment.mjs` 精确替换三源 HTTPS Origin 并输出各站独立的 `_headers` 文件，做到本地三端口联调与公网三域名静态部署 100% 同构。

---

## 3. 系统拓扑、交互时序与 `sly_data` 逐跳隐私链（HLD）

```mermaid
flowchart TD
    U["用户浏览器（BYOK 密钥本地隔离）"] --> O1["Origin 1：VeriMesh Procurement Desk"]
    O1 --> A1["verimesh_concierge（前台与 CRUSE 渲染）"]
    A1 --> A2["procurement_negotiator（跨源比选与策略守卫）"]
    A1 --> A3["settlement_executor（仅限不可逆结算与撤销）"]
    A2 -->|"隐藏 iframe 读桥 + 同意卡片"| O2["Origin 2：NordGrid Compute Exchange"]
    A2 -->|"隐藏 iframe 读桥 + 同意卡片"| O3["Origin 3：HeliosGrid EcoAudit & Escrow"]
    O2 -->|"独立弹窗 confirmsInWindow + sly_data"| U
    O3 -->|"独立弹窗 confirmsInWindow + sly_data"| U
    A3 -->|"本地定制 dialog 强确认 + ECDSA 签名回执"| L1["Settlement Ledger + oaw-trust-kit"]
```

### 3.1 端到端交互时序表

| 阶段步骤 | 执行节点 | 核心动作与协议载体 | 强制门禁与可验证产出 |
|---|---|---|---|
| ① 发现与验真 | `verimesh-desk` + `<oaw-trust-inspector>` | 读取三源 `agent-manifest.json`、`.well-known/agent-card.json`、`.well-known/nanda-agent.json` | 确认 CORS `*`、闭环 `allowed_peers`、零通配符 `sly_data` |
| ② 需求结构化 | `verimesh_concierge` | 若缺 GPU 型号/时长/预算/碳排上限，调 `render_cruse` 渲染单一聚合 `form` | 仅在缺参时渲染，纯聊天亦可直接补充 |
| ③ 跨源询价 | `procurement_negotiator` → `nordgrid_compute` ∥ `helios_ecoaudit` | 浏览器弹同意卡片后经 `action-bridge.html` 隐藏 iframe 调用 `issue_signed_quote` | 获两份符合 `signed-quote.schema.json` 的 ECDSA 签名报价 |
| ④ 独立审计与策略过滤 | `procurement_negotiator` → `helios_ecoaudit` + `policy-guard.js` | 调用 `audit_signed_quote` 复验签名与碳强度，本地执行预算/合规/碳排/优选区域过滤 | 淘汰超预算或验签失败报价，输出合规排名 |
| ⑤ CRUSE 多维呈现 | `verimesh_concierge` | 调用 `render_cruse` 输出价格与碳排 `chart`（柱状图）+ `table` + `choice` 方案卡 | 全部数值源自工具返回，严禁编造指标 |
| ⑥ 跨源锁单/托管 | `nordgrid_compute` / `helios_ecoaudit` 弹窗 | 打开目标源确认窗，用户核对参数并输入组织/邮箱后写入 `sly_data` 私有令牌 | 模型不可见令牌，拒绝则零状态变更 |
| ⑦ 本地结算与回执 | `settlement_executor` → `commit_settlement` | 校验 `expectedTotalCents` 与报价签名 → 读 `sly_data` 计算关联指纹 → 弹定制 `<dialog>` → 签发 ECDSA 回执 | 回执写入本地台账并可在验签器一键复验 |
| ⑧ 争议撤销 | `settlement_executor` → `revoke_settlement` | 先调 `lookup_settlement` 取实时违约金 → 校验 `expectedFeeCents` → 弹确认窗撤销 | 违约金变化立即拒绝，防 TOCTOU 漂移 |

### 3.2 `sly_data` 逐跳具名白名单契约（零通配符）

| 站点与智能体 | `from_downstream.sly_data` | `to_upstream.sly_data` | `to_downstream.sly_data` | 绑定动作声明 |
|---|---|---|---|---|
| `verimesh-desk` / `verimesh_concierge` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | 仅透传给前端展示卡片与下游 `settlement_executor`，LLM 不可见 |
| `verimesh-desk` / `procurement_negotiator` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | `["nordgrid_reservation_token", "escrow_receipt_id"]` | 接收 Origin 2/3 弹窗写入的私有令牌并上浮至 `verimesh_concierge` |
| `verimesh-desk` / `settlement_executor` | `[]` | `[]` | `[]` | `commit_settlement` 声明 `slyData: { reads: ["nordgrid_reservation_token", "escrow_receipt_id"] }`，将两枚令牌的 SHA-256 哈希绑定入 `auditDigest` |
| `nordgrid-compute` / `nordgrid_broker` | `[]` | `["nordgrid_reservation_token"]` | `[]` | `lock_capacity_reservation`（`bridge`）声明 `slyData: { writes: ["nordgrid_reservation_token"] }` |
| `helios-ecoaudit` / `helios_auditor` | `[]` | `["escrow_receipt_id"]` | `[]` | `open_arbitration_escrow`（`bridge`）声明 `slyData: { writes: ["escrow_receipt_id"] }` |

---

## 4. 详细接口、动作与数据契约（LLD）

### 4.1 冻结 JSON Schema 清单

- `contracts/schemas/signed-quote.schema.json`：定义跨源签名报价信封（`schemaVersion: "oaw-quote/1.0"`、`quoteId`、`providerId`、`providerName`、`providerOrigin`、`clusterId`、`gpuModel`、`gpuHours`、`startDate`、`priorityTier`、`region`、`energySource`、`complianceTags`、`carbonGPerKwh`、`totalCarbonKg`、`unitRateCents`、`subtotalCents`、`greenCertFeeCents`、`totalCents`、`slaUptimePct`、`issuedAt`、`expiresAt`、`intentHashSha256`、`signatureAlg`、`signatureB64`、`keyFingerprint`、`publicKeyJwk`）。
- `contracts/schemas/verifiable-receipt.schema.json`：定义结算/撤销/锁单/托管 4 类不可逆动作的统一可验证加密回执（必填公共头：`schemaVersion: "oaw-receipt/1.0"`、`receiptId`、`actionType`、`status`、`quoteId`、`providerId`、`clusterId`、`gpuHours`、`buyerOrg`、`buyerEmail`、`totalCents`、`cancellationFeeCents`、`carbonGPerKwh`、`totalCarbonKg`、`issuedAt`、`intentHashSha256`、`signatureAlg`、`signatureB64`、`keyFingerprint`、`publicKeyJwk`；可选审计扩展：`policySnapshot`、`revokeReason`、`auditDigest`、`disputeWindowHours`）。注：在 `capacity_lock` 与 `arbitration_escrow` 跨源弹窗场景中，`buyerOrg` 与 `buyerEmail` 由访问者在目标源独立窗口内亲自填写（避免经调用方 LLM 泄露 PII），`clusterId`/`gpuHours`/`carbonGPerKwh`/`totalCarbonKg` 由目标源依据报价与集群目录确定性计算并签入回执。
- `contracts/schemas/policy-envelope.schema.json`：定义买方采买策略守卫入参（`maxBudgetCents`、`maxCarbonGPerKwh`、`requiredCompliance`、`preferredRegions`、`requireAuditPass`）。

### 4.2 本页动作矩阵（`site-actions.js`，统一 `availability: "local-only"`）

| 站点 | 动作名（Runtime 工具名 `website_<name>`） | `effect` | 确认与 `slyData` 机制 | 核心入参摘要 |
|---|---|---|---|---|
| `verimesh-desk` | `get_desk_state` | `read` | 无 | `{}`（返回策略默认值、目录、今日日期、页面草稿与已签结算列表） |
| `verimesh-desk` | `get_governance_policies` | `read` | 无 | `{}`（解析 `policies.html` 碳排/取消/仲裁规则） |
| `verimesh-desk` | `evaluate_policy_fit` | `read` | 无 | `{ quotes[], maxBudgetCents, maxCarbonGPerKwh, requiredCompliance[], preferredRegions?, requireAuditPass? }` |
| `verimesh-desk` | `build_comparison_view` | `read` | 无 | `{ quotes[] }`（通过 `cruse-builders.js` 输出规范 CRUSE `chart` + `table`） |
| `verimesh-desk` | `prefill_settlement_form` | `write` | 可逆表单写入 | `{ quoteId, providerId, clusterId, gpuHours, totalCents, carbonGPerKwh }` |
| `verimesh-desk` | `lookup_settlement` | `read` | 无 | `{ receiptId, buyerEmail }`（返回回执与实时取消费 `cancellationFeeCents`） |
| `verimesh-desk` | `commit_settlement` | `irreversible` | 本地定制 `<dialog>`；`slyData.reads: ["nordgrid_reservation_token", "escrow_receipt_id"]` | `{ quoteId, providerId, clusterId, gpuHours, expectedTotalCents, carbonGPerKwh, buyerOrg, buyerEmail, signedQuote?, policySnapshot? }` |
| `verimesh-desk` | `revoke_settlement` | `irreversible` | 本地定制 `<dialog>` + 费用防漂移 | `{ receiptId, buyerEmail, expectedFeeCents, reason }` |
| `nordgrid-compute` | `get_provider_state` | `read` | 无 | `{}`（北欧水电/地热集群目录、电价、碳强度与实时可用容量） |
| `nordgrid-compute` | `search_clusters` | `read` | 无 | `{ gpuModel?, minGpuHours, maxCarbonGPerKwh?, region? }` |
| `nordgrid-compute` | `issue_signed_quote` | `read` | WebCrypto ECDSA P-256 签发 | `{ clusterId, gpuHours, startDate, priorityTier }` |
| `nordgrid-compute` | `lock_capacity_reservation` | `irreversible` | 本地定制 `<dialog>` | `{ quoteId, clusterId, gpuHours, startDate, priorityTier, expectedTotalCents, buyerOrg, buyerEmail }` |
| `helios-ecoaudit` | `get_auditor_state` | `read` | 无 | `{}`（备援算力目录、独立审计标准与已知可信签发指纹） |
| `helios-ecoaudit` | `issue_signed_quote` | `read` | WebCrypto ECDSA P-256 签发 | `{ clusterId, gpuHours, startDate, priorityTier }` |
| `helios-ecoaudit` | `audit_signed_quote` | `read` | 离线 ECDSA 验签 + 碳排/预算合规打分 | `{ signedQuote, maxBudgetCents?, maxCarbonGPerKwh?, requiredCompliance?, preferredRegions?, requireAuditPass? }` |
| `helios-ecoaudit` | `open_arbitration_escrow` | `irreversible` | 本地定制 `<dialog>` | `{ quoteId, providerId, clusterId, gpuHours, expectedTotalCents, carbonCapGPerKwh, disputeWindowHours, buyerOrg, buyerEmail }` |

### 4.3 跨源桥接动作矩阵（`bridge/bridge-actions.js`，统一 `availability: "bridge"` + 精确 `callerOrigins`）

| 站点 | 桥接动作名 | `effect` | `confirmsInWindow` & `slyData` | 跨源入参摘要（零 PII 透传） |
|---|---|---|---|---|
| `verimesh-desk` | `get_desk_state` / `get_governance_policies` / `evaluate_policy_fit` | `read` | `false` / 无 | 与 4.2 本页只读入参 100% 同构 |
| `nordgrid-compute` | `get_provider_state` / `search_clusters` / `issue_signed_quote` | `read` | `false` / 无 | 与 4.2 本页只读入参 100% 同构 |
| `nordgrid-compute` | `lock_capacity_reservation` | `irreversible` | `confirmsInWindow: true`；`slyData.writes: ["nordgrid_reservation_token"]` | `{ quoteId, clusterId, gpuHours, startDate, priorityTier, expectedTotalCents }`（`buyerOrg`/`buyerEmail` 在目标源弹窗内由访问者亲填） |
| `helios-ecoaudit` | `get_auditor_state` / `issue_signed_quote` / `audit_signed_quote` | `read` | `false` / 无 | 与 4.2 本页只读入参 100% 同构 |
| `helios-ecoaudit` | `open_arbitration_escrow` | `irreversible` | `confirmsInWindow: true`；`slyData.writes: ["escrow_receipt_id"]` | `{ quoteId, providerId, clusterId, gpuHours, expectedTotalCents, carbonCapGPerKwh, disputeWindowHours }`（`buyerOrg`/`buyerEmail` 在目标源弹窗内由访问者亲填） |

### 4.4 并发实现零交集文件归属划分

1. **Worker 1（SDK + 构建基础设施 + 仓根配置）**：`README.md`、`.gitignore`、`package.json`、`LICENSE`、`packages/oaw-trust-kit/*`、`scripts/*`、`tests/trust-kit.test.mjs`。
2. **Worker 2（Origin 1 主站 `verimesh-desk`）**：`sites/verimesh-desk/*`（不含由 `scripts/build-networks.mjs` 同步生成的 `runtime/` 与 `kit/`）。
3. **Worker 3（Origin 2 `nordgrid-compute` + Origin 3 `helios-ecoaudit` + 集成测试）**：`sites/nordgrid-compute/*` 与 `sites/helios-ecoaudit/*`（不含由 `scripts/build-networks.mjs` 同步生成的 `runtime/` 与 `kit/`）、`tests/settlement-and-quotes.test.mjs`、`tests/conformance-runner.mjs`。

---

## 5. 审计边界、风险与只读复核命令

### 5.1 审计边界（诚实声明）

- **本地无头浏览器核验与真实外部模型调用边界**：本地测试环境采用真实无头 Chrome 运行开放协议一致性校验工具的全部静态规则（`S1–S2 / M1–M5 / L1 / N1–N12 / F1 / R1`）与脚本化浏览器页面规则（`P1 / P3 / P4 / P5 / P6`）；本地 loopback 三源预期产生 `S2 site.https: WARN` 且必须达成 `0 FAIL`；其中 `P2 page.model` 需有效外部 LLM Router Key，若本地未注入真实外部 Key，验收报告将如实标注 `P2` 为「待配置 BYOK Key 后在公网 HTTPS 实测」，绝不冒充已测通过。
- **公网 HTTPS 部署与人工发布边界**：实现与验证阶段先完成本地三独立源闭环自测与 `scripts/build-deployment.mjs` 生产包生成；公网静态托管推送、外部平台规则页面人工复核与人工实录演示视频均留待最终发布确认阶段由维护者本人完成。
- **未覆盖边界**：本系统为纯前端静态开放协议参考实现，不接入真实支付扣款或云厂商真实 GPU 调度 API，所有算力库存、签发密钥与托管状态均在浏览器内存及 `localStorage` 中仿真运行并向访问者明示。

### 5.2 只读契约与工程复核命令（写入本文不代表本轮再次执行）

```bash
# 只读核对本仓 Schema 合法性、单元测试与三源构建产物
node -e 'for (const f of ["contracts/schemas/signed-quote.schema.json","contracts/schemas/verifiable-receipt.schema.json","contracts/schemas/policy-envelope.schema.json"]) JSON.parse(require("fs").readFileSync(f,"utf8")); console.log("SCHEMAS_JSON_OK");'
npm test
node scripts/build-deployment.mjs --check-only
```

本文不包含任何真实凭据、API 密钥、私钥、Token 或原始私有日志。
