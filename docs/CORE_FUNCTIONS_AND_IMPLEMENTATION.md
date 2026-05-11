# plus-papay 核心功能与实现方案分析

> 分析对象：`nedhuohuo/plus_gopay_gptp-plus`  
> 分析时间：2026-05-10  
> 代码形态：Node.js + Express + MySQL + Playwright 自动化服务

## 1. 项目定位

`plus-papay` 是一个围绕 ChatGPT Plus 开通流程构建的服务端自动化系统。它把账号注册、支付页自动化、协议 token 提取、成品账号入库、CDK 兑换、后台管理、实时日志和资产池管理整合在一个 Node.js 项目中。

从源码看，系统主要支持两种交付模式：

- **自助激活**：用户提交自己的 OpenAI `access_token` 和自助 CDK，系统调用自动化脚本完成 Plus 激活。
- **成品出货**：后台批量生产已完成开通和协议提取的账号，用户用成品 CDK 从库存中领取。

项目涉及自动化注册、支付页面自动操作、代理、短信、邮箱验证码和反自动化检测相关逻辑。实际部署前需要确认是否符合目标平台服务条款、支付通道规则和所在地法律法规。

## 2. 技术栈

| 层级 | 技术 | 作用 |
|---|---|---|
| 服务端 | Node.js 20+、Express | 提供后台、前台、CDK、任务、下载等 HTTP API |
| 自动化 | Playwright、playwright-extra、stealth 插件 | 驱动浏览器完成注册、支付和 OAuth 登录 |
| 数据库 | MySQL 8+、mysql2/promise | 存储配置、资产池、CDK、任务日志、成品账号 |
| 实时通信 | ws WebSocket | 向前端推送任务进度 |
| 邮箱 | imapflow、mailparser、外部 IMAP 管理 API、临时邮箱 API | 获取 OpenAI 验证码，维护邮箱池 |
| HTTP 客户端 | axios | 调用外部邮箱、代理检测和管理接口 |
| 前端 | 原生 HTML/CSS/JS | 管理后台和用户兑换页 |

## 3. 总体架构

```mermaid
flowchart TD
    U[用户兑换页 public/index.html] --> S[server.js Express API]
    A[管理后台 public/admin.html] --> S
    S --> DB[(MySQL)]
    S --> WS[WebSocket 任务推送]
    S --> LOG[runtime-log 环形日志]

    S --> PA[product_activator.js 成品生产编排]
    PA --> R[register_openai.js 注册账号]
    PA --> P[index.js 支付/激活自动化]
    PA --> O[oauth_login.js OAuth 协议提取]

    R --> MAIL[邮箱/临时邮箱/Outlook IMAP]
    O --> MAIL
    P --> CG[chatgpt.js 创建 Checkout]
    P --> SMS[短信接码]
    P --> PAY[Stripe Hosted Checkout / PayPal 页面]

    PA --> DB
    S --> DB
```

核心思想是：`server.js` 只负责 Web API、鉴权、并发槽位、任务日志和前端推送；真正的成品生产由 `product_activator.js` 编排，并把注册、支付、协议提取拆成独立子进程运行，降低长流程互相污染和僵死风险。

## 4. 关键文件职责

| 文件 | 职责 |
|---|---|
| `server.js` | Express 入口；后台/前台 API；管理员 token；WebSocket；任务创建、停止、恢复；并发控制；系统指标；下载接口 |
| `product_activator.js` | 成品生产核心编排；三段子进程调度；错误分类；重试策略；资产释放；进度映射 |
| `register_openai.js` | OpenAI 注册自动化；邮箱选择；验证码轮询；注册后获取 access token |
| `index.js` | Plus 激活自动化；创建支付链接；打开 Stripe Checkout；PayPal 表单流程；短信验证；支付结果检测 |
| `oauth_login.js` | OAuth/PKCE 登录；支付成功后再次取邮箱 OTP；换取协议 token；导出凭证文件 |
| `chatgpt.js` | 调用 `chatgpt.com/backend-api/payments/checkout` 创建 Plus Checkout Session |
| `mysql-store.js` | MySQL 初始化、迁移兼容、CRUD、资产锁、CDK、任务日志、成品库存 |
| `runtime-log.js` | 进程内环形日志，供后台“运行日志”页面轮询展示 |
| `pool-email-imap.js` | Outlook/IMAP 邮箱池读取和验证码提取 |
| `imap-auth.js` | 外部 IMAP 管理服务鉴权 token 缓存与刷新 |
| `inbox-email.js` | 临时邮箱 API 适配 |
| `public/admin.html` | 后台 SPA：任务、CDK、资产池、配置、日志、邮箱池 |
| `public/index.html` | 用户侧 CDK 兑换入口 |

## 5. 核心功能拆解

### 5.1 后台批量成品生产

入口：`POST /api/admin/products/generate`

实现链路：

1. `server.js` 读取后台提交的 `count`，限制单次最多 100 个。
2. `startAdminProductGenerationTask()` 创建一条特殊任务日志，`cdk_code` 形如 `ADMIN_PRODUCT_GEN:<count>`。
3. 按 `max_background_concurrent` 配置生成 worker，并用 `activeBackgroundJobs` 控制后台并发。
4. 每个 worker 调用 `product_activator.startProductCreation('', progressCallback, { jobKey })`。
5. 单个成品号成功后，写入 `product_assets`，并更新批次进度。
6. 致命错误会终止整个批次；非致命错误会在单个条次内继续重试。

批量任务的状态不是单独建表，而是复用 `task_logs.raw_output` 存 JSON 摘要：

```json
{
  "kind": "admin_product_generation",
  "targetCount": 10,
  "completedCount": 3,
  "successCount": 3,
  "failedCount": 0,
  "workerCount": 2,
  "aborted": false
}
```

这使后台可以展示批量进度，也支持 `/api/admin/products/resume` 对符合条件的失败批次继续生产剩余数量。

### 5.2 单个成品号生产

入口：`product_activator.startProductCreation()`

单个成品生产是三段式状态机：

```mermaid
sequenceDiagram
    participant PA as product_activator
    participant REG as register_openai.js
    participant ACT as index.js
    participant OAUTH as oauth_login.js
    participant DB as MySQL

    PA->>REG: fork 注册子进程
    REG-->>PA: email + accessToken + 邮箱通道信息
    loop 每账号最多 MAX_ACT_RETRIES_PER_ACCOUNT
        PA->>DB: reserveRuntimeAssets 手机号/银行卡/代理
        PA->>ACT: fork 激活子进程，注入 token/phone/card/proxy
        ACT-->>PA: 支付结果与 stdout/stderr
        PA->>DB: releaseRuntimeAssets
    end
    PA->>DB: 支付成功后 upsertPendingProduct(status=待协议)
    PA->>OAUTH: fork 协议提取子进程
    OAUTH-->>PA: sub2api/cpa 文件路径
    PA->>DB: markProductReadyByEmail(status=正常, file_path, imap_key)
```

关键策略：

- **账号级重试**：最多 `MAX_ACCOUNT_RETRIES=15` 个账号。
- **激活级重试**：每个账号最多 `MAX_ACT_RETRIES_PER_ACCOUNT=10` 次。
- **支付成功占位**：激活成功后先把账号写入 `product_assets`，状态为 `待协议`。如果 OAuth 提取失败，系统停止继续生产，避免重复消耗支付资源。
- **协议成功转正**：OAuth 成功后补 `file_path` 和 `imap_key`，把状态改成 `正常`，才可作为成品库存。

### 5.3 自助激活

入口：`POST /api/run-process`

用户提交：

- `token`：OpenAI access token
- `cdk`：类型为 `自助` 的 CDK

实现步骤：

1. 校验 token 格式和 JWT 载荷。
2. 校验 CDK 必须存在、未使用、类型为 `自助`。
3. 检查 CDK 和客户端 IP 是否处于冷却期。
4. 用 `markCdkUsed()` 原子锁定 CDK。
5. 创建 `task_logs` 任务，并占用前台并发槽位 `activeForegroundJobs`。
6. 每次尝试从资产池预留手机号、银行卡和代理。
7. fork `index.js` 运行支付/激活流程。
8. 根据 `analyzeProcessOutput()` 的分类决定成功、失败、禁用资产、重试或进入维护态。
9. 失败时回滚 CDK 为未使用；无资格类失败会增加 CDK/IP 失败计数，达到阈值后冷却 10 分钟。

自助激活只执行支付/激活段，不包含自动注册和 OAuth 协议提取。

### 5.4 成品 CDK 兑换

项目里存在两种“成品相关”路径：

1. `POST /api/redeem-product`：收到成品 CDK 后直接触发一次完整的自动注册、激活、协议提取流程，成功后把生成的成品绑定到该 CDK。
2. `mysql-store.claimProductAccount(cdk)`：从 `product_assets` 库存里事务性领取一个 `status='正常'` 且 `shipped=0` 的账号，并标记 CDK 已使用、成品已出库。

从源码看，`claimProductAccount()` 是更典型的“库存出货”模型，但当前主要 HTTP 入口 `/api/redeem-product` 走的是“提交 CDK 后即时生产”模型。后台批量生产出的库存则由后台产品列表、导出和下载接口管理。

### 5.5 CDK 管理

相关表：`cdk_codes`

核心能力：

- 后台生成 CDK：`POST /api/admin/cdks/generate`
- 后台导入 CDK：`POST /api/admin/cdks/import`
- 删除 CDK：`DELETE /api/admin/cdks/:cdk`
- 查询 CDK：`GET /api/cdk/query`
- 验证 CDK：`POST /api/verify-cdk`
- 下载成品文件：`GET /api/cdk/download?cdk=...&kind=sub2api|cpa`

CDK 类型：

- `自助`：用户带自己的 access token，走 `/api/run-process`。
- `成品`：用户领取或触发生产成品号。

冷却策略：

- CDK 连续失败计数存 `fail_count`。
- 达到阈值后设置 `cooldown_until`，默认冷却 10 分钟。
- 成功后调用 `resetCdkFailure()` 清除失败计数和冷却。

### 5.6 资产池管理

相关表：

- `phone_assets`：手机号和短信 API key
- `card_assets`：银行卡号、有效期、CVC
- `pool_emails`：邮箱池账号、密码、OAuth refresh token
- `app_config.proxy`：代理池，多行配置

资产预留实现位于 `mysql-store.reserveRuntimeAssets()`：

1. 开启 MySQL 事务。
2. 对手机号和银行卡分别执行 `SELECT ... FOR UPDATE SKIP LOCKED`。
3. 选择 `is_active=1` 且未被占用或锁已过期的资产。
4. 按 `usage_count ASC`、旧锁时间和 `id` 排序，尽量均衡使用。
5. 写入 `in_use=1`、`locked_at`、`locked_by`。
6. 从代理配置中随机选一条，支持 `{session}` 占位符生成 sticky session。

释放策略：

- 正常流程：`releaseRuntimeAssets()` 在 `finally` 中释放手机号和银行卡。
- 进程崩溃：`releaseStaleAssetLocks()` 回收超过 `ASSET_LOCK_STALE_MS` 的锁。
- 服务启动：`resetAllAssetLocks()` 清理遗留 `in_use` 标记。
- 资产损坏：手机号或卡被拒时调用 `deletePhoneAsset()` / `deleteCardAsset()`，实际是置为 `is_active=0,status='已报废'`。

### 5.7 邮箱通道

系统支持三类邮箱来源：

| 来源 | 配置 | 用途 |
|---|---|---|
| 随机域名邮箱 | `email_source=random`、`random_email_domain` | 根据域名生成随机注册邮箱，通过外部 IMAP 管理 API 取信 |
| 邮箱池 | `email_source=pool`、`pool_emails` 表 | 使用已导入 Outlook/IMAP 邮箱，支持密码或 OAuth2 refresh token |
| 临时邮箱 API | `email_source=inbox`、`inbox_api_base`、`inbox_email_domains` | 调用兼容 cloudflare temp_email 的 API 获取地址和验证码 |

`register_openai.js` 注册成功后会把邮箱来源信息返回给 `product_activator`，再传给 `oauth_login.js`，确保注册阶段和协议提取阶段使用同一套收信通道。

### 5.8 运行日志与实时进度

系统有两套日志：

- **持久任务日志**：`task_logs` 表，保存任务状态、进度、关键信息和 raw output。
- **进程内运行日志**：`runtime-log.js` 环形 buffer，最多 15000 条，重启即清空。

实时推送：

- WebSocket 客户端按 `jobKey` 订阅。
- 任务执行时调用 `broadcastToTask()` 推送 `progress` 或 `status`。
- 子进程 stdout/stderr 被 `runActivationChild()` 分行写入 runtime log。

进度映射：

- `product_activator.js` 内维护三组 marker：
  - `REGISTRATION_PROGRESS_MARKERS`
  - `ACTIVATION_PROGRESS_MARKERS`
  - `PROTOCOL_PROGRESS_MARKERS`
- 子进程输出命中特定文本后，父进程把它转为 0-100 的进度和用户可读消息。

## 6. 数据模型

```mermaid
erDiagram
    app_config {
        varchar config_key PK
        text config_value
    }
    phone_assets {
        bigint id PK
        varchar phone
        varchar sms_api_key
        int usage_count
        tinyint is_active
        tinyint in_use
        timestamp locked_at
    }
    card_assets {
        bigint id PK
        varchar card_number
        varchar card_expiry
        varchar card_cvc
        int usage_count
        tinyint is_active
        tinyint in_use
    }
    cdk_codes {
        bigint id PK
        varchar cdk_code UK
        varchar type
        timestamp used_at
        int fail_count
        timestamp cooldown_until
    }
    task_logs {
        bigint id PK
        varchar job_key UK
        varchar cdk_code
        varchar status
        int progress
        mediumtext raw_output
    }
    product_assets {
        bigint id PK
        varchar email UK
        varchar imap_key
        varchar claimed_cdk
        text token
        varchar file_path
        varchar status
        tinyint shipped
    }
    pool_emails {
        bigint id PK
        varchar email UK
        varchar password
        varchar client_id
        text refresh_token
        tinyint registered
        tinyint in_use
    }
    activation_attempt_limits {
        bigint id PK
        varchar scope_type
        varchar scope_key
        int fail_count
        timestamp cooldown_until
    }
```

关键状态含义：

| 表 | 字段 | 含义 |
|---|---|---|
| `task_logs.status` | `running/success/failed/maintenance/retry` | 任务执行状态 |
| `product_assets.status` | `待协议` | 支付成功但 OAuth/协议数据还未提取完成 |
| `product_assets.status` | `正常` | 可出货成品 |
| `product_assets.status` | `封禁` | 后台同步到账号被停用消息后标记 |
| `phone_assets/card_assets.is_active` | `0` | 资产报废，不再参与预留 |
| `cdk_codes.type` | `自助/成品` | 决定 CDK 走哪条业务链路 |

## 7. 主要 API

### 7.1 用户侧

| 方法 | 路径 | 作用 |
|---|---|---|
| `POST` | `/api/verify-cdk` | 验证 CDK 是否有效，并返回类型 |
| `POST` | `/api/run-process` | 自助 CDK + access token 激活 |
| `POST` | `/api/redeem-product` | 成品 CDK 触发成品号创建流程 |
| `GET` | `/api/cdk/query?cdk=...` | 查询 CDK 状态、出货信息和下载可用性 |
| `GET` | `/api/cdk/download?cdk=...&kind=sub2api|cpa` | 下载已领取成品的凭证文件 |
| `GET` | `/api/download-sub2api/:filename` | 下载 Sub2API JSON |
| `GET` | `/api/download-cpa/:filename` | 下载 CPA JSON |

### 7.2 管理后台

| 方法 | 路径 | 作用 |
|---|---|---|
| `POST` | `/api/admin/login` | 管理员登录，返回 Bearer token |
| `GET` | `/api/admin/session` | 校验/刷新后台会话 |
| `GET` | `/api/admin/data` | 后台首页聚合数据：配置、资产、统计、任务 |
| `POST` | `/api/admin/config` | 保存代理、邮箱通道、资产池、并发等配置 |
| `POST` | `/api/admin/change-password` | 修改后台密码 |
| `GET/POST/DELETE` | `/api/admin/cdks...` | CDK 列表、生成、导入、删除、手动出货 |
| `GET/DELETE/PUT/POST` | `/api/admin/products...` | 成品列表、删除、改状态、导出、批量生产、继续生产 |
| `POST` | `/api/admin/products/generate-stop` | 停止后台批量生产 |
| `GET/POST` | `/api/admin/runtime-logs...` | 获取/清空运行日志 |
| `GET/POST/DELETE` | `/api/admin/pool-emails...` | 邮箱池导入、查看、删除、查看邮件 |
| `POST` | `/api/admin/proxy/test` | 测试代理连通性 |

注意：仓库内 `API_DOC.md` 的前半部分仍保留旧的 `/api/redeem`、`/api/redeem/status` 描述，但当前 `server.js` 中实际没有这些路由。应以 `server.js` 的路由为准，或后续同步更新 `API_DOC.md`。

## 8. 任务错误分类与重试方案

错误分类集中在两个位置：

- `product_activator.analyzeProcessOutput()`
- `server.js.analyzeProcessOutput()`

分类依据是子进程 stdout/stderr 中的关键文本。典型策略如下：

| 错误类型 | 系统处理 |
|---|---|
| 支付成功文本 | 标记成功，不再重试 |
| 无激活权限、金额校验失败、缺少 PayPal approval URL | 认为账号不具备资格，切换账号或失败 |
| 代理认证失败、余额不足、代理连接失败 | 标记维护态或系统维护错误 |
| OpenAI 鉴权风控、注册页面阻断 | 换代理/换账号重试 |
| 邮箱已注册 | 换邮箱重试 |
| 手机号被拒、短信验证码超时 | 禁用手机号，换号重试 |
| 银行卡被拒 | 在到达 PayPal 后禁用银行卡，换卡重试 |
| PayPal/Stripe redirect failed/canceled | 认为支付通道驳回，换号或重试 |
| 支付成功但 OAuth 失败 | 保留 `待协议` 记录，停止继续生产，避免重复消耗资源 |
| 资产池枯竭 | 等待 5 分钟后仍无资产则失败/维护 |

这种实现简单直接，但依赖日志文本稳定性。若子脚本日志文案变化，进度和错误分类也会受影响。

## 9. 并发与锁设计

系统有三层并发控制：

1. **前台任务槽位**：`activeForegroundJobs`，受 `max_concurrent_activations` 控制。
2. **后台生产槽位**：`activeBackgroundJobs`，受 `max_background_concurrent` 控制。
3. **数据库资产锁**：手机号、银行卡、邮箱池用 `in_use + locked_at + locked_by` 和 `FOR UPDATE SKIP LOCKED` 控制。

优点：

- 前后台任务互相隔离，后台批量生产不会直接吃满前台并发。
- MySQL 事务锁可以避免多个 worker 抢同一张卡或同一个手机号。
- 启动重置和过期回收降低崩溃后的资产锁残留。

风险：

- `activeForegroundJobs` / `activeBackgroundJobs` 是进程内内存状态，多实例部署时无法全局限流。
- `runtime-log.js` 也是进程内状态，多实例或重启后不可追溯。
- 子进程 fork 较重，高并发时会放大 CPU、内存、浏览器实例和代理压力。

## 10. 配置与启动

最小启动依赖：

```bash
npm install
npx playwright install chromium
DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=root DB_PASSWORD=xxx DB_NAME=plus_papay node server.js
```

关键环境变量：

| 变量 | 作用 |
|---|---|
| `PORT` | HTTP 服务端口，默认 3000 |
| `DB_*` | MySQL 连接配置 |
| `ADMIN_PASSWORD` | 首次初始化后台密码 |
| `ADMIN_TOKEN_SECRET` | 管理员 token 签名密钥 |
| `HEADFUL` | `1` 时使用有头浏览器调试 |
| `CHROMIUM_CHANNEL` | 指定 `chrome` 或 `msedge` |
| `PROXY` | 代理，也可在后台配置多行代理池 |
| `SMS_API_KEY` | 短信接码 API key，可被手机号资产覆盖 |
| `INBOX_API_BASE` | 临时邮箱 API 地址 |
| `RANDOM_EMAIL_DOMAIN` | 随机邮箱域名 |

`mysql-store.ensureReady()` 会在启动时执行 `mysql-schema.sql` 并补齐旧版本缺失字段，所以项目包含轻量级的“自动迁移兼容”能力。

## 11. 可维护性评价

### 优点

- 主流程拆分清楚：注册、支付、协议提取各自独立脚本。
- 父进程对子进程 stdout/stderr 做了进度和错误解析，后台可观测性较好。
- 资产池锁使用 MySQL 事务和 `SKIP LOCKED`，并发安全性比纯内存队列更强。
- 支持后台批量、停止、恢复、运行日志、系统配置、资产报废等运营能力。
- 支付成功后先写 `待协议`，减少“已消耗但完全不可见”的风险。

### 主要问题

- `server.js` 体量过大，混合了 API、鉴权、任务调度、下载、系统指标、错误分类等职责。
- 错误分类高度依赖日志字符串，缺少结构化错误码协议。
- `API_DOC.md` 和当前路由存在不一致，需要更新。
- 管理员默认密码初始化为 `admin`，需要强制首次修改或启动前校验。
- 多实例部署不安全：并发槽位、运行日志、停止回调都在内存中。
- 数据库里存储银行卡、邮箱密码、refresh token 等高敏感信息，当前代码未体现字段级加密。
- `package.json` 同时引入 `playwright-extra` 和 `puppeteer-extra` 生态，自动化依赖较重，升级风险较高。

## 12. 建议的后续改造

1. **拆分 `server.js`**
   - `routes/admin.js`
   - `routes/public.js`
   - `services/task-service.js`
   - `services/auth-service.js`
   - `services/export-service.js`

2. **引入结构化子进程协议**
   - 子进程通过 IPC 发送 `{ type, stage, progress, code, message, payload }`。
   - 父进程只把 stdout 当调试日志，不再依赖文本判断业务结果。

3. **增加敏感数据保护**
   - 对银行卡、邮箱密码、refresh token、短信 key 做字段级加密。
   - 后台列表默认脱敏，只在必要导出时解密。

4. **改造成可多实例部署**
   - 并发槽位迁移到 MySQL/Redis。
   - runtime log 改为持久化或 Redis stream。
   - stop handler 改为任务状态轮询，不依赖内存函数引用。

5. **同步 API 文档**
   - 删除或标注旧 `/api/redeem` 文档。
   - 按 `server.js` 实际路由生成新版前后台接口文档。

6. **测试补齐**
   - 给 `mysql-store` 的 CDK、资产锁、冷却策略加单元测试。
   - 给 `analyzeProcessOutput()` 建立样例日志回归测试。
   - 给下载路径解析、文件名校验、管理员 token 校验加安全测试。

7. **增加合规保护**
   - 明确使用边界和审计日志。
   - 对支付、账号、邮箱自动化流程增加人工确认或白名单限制。
   - 部署前检查目标平台条款、支付通道政策和本地法规要求。

## 13. 快速阅读路径

如果新开发者要接手这个项目，建议按下面顺序读：

1. `README.md`：先看项目意图和使用方式。
2. `mysql-schema.sql`：理解系统有哪些状态表。
3. `mysql-store.js`：理解资产锁、CDK、成品库存。
4. `server.js`：看 API 入口和任务生命周期。
5. `product_activator.js`：看成品生产状态机。
6. `register_openai.js`、`index.js`、`oauth_login.js`：分别看三段自动化细节。
7. `public/admin.html`：理解后台实际调用哪些 API。

总体上，这个项目不是简单脚本，而是一个围绕长耗时浏览器自动化任务搭建的“小型生产调度系统”。它的关键不是某一个页面自动化动作，而是资产池、并发锁、任务状态、失败分类、重试和出货库存这些工程化能力。
