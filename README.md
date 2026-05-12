# plus-papay

> ChatGPT Plus 自动化开通与成品管理工具（PayPal 通道）
>
> 支持 OpenAI 账号注册、0 元 Stripe Checkout、PayPal 支付占位、OAuth 协议 token 提取、MySQL 成品出库、后台任务管理与 CDK 兑换。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node](https://img.shields.io/badge/Node-%3E%3D20-339933?logo=node.js&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)
![Playwright](https://img.shields.io/badge/Playwright-1.59-2EAD33?logo=playwright&logoColor=white)
![Status](https://img.shields.io/badge/status-experimental-orange)

仓库：<https://github.com/432539/plus_gopay_gptp-plus>

---

## 项目概述

`plus-papay` 是一个基于 **Node.js + Playwright + MySQL** 的服务端自动化系统，核心目标是把 ChatGPT Plus 相关的注册、支付、协议提取、成品入库与后台出库流程串成一条可观测、可重试、可批量执行的链路。

它主要包含三类能力：

- **注册链路**：OpenAI 账号自动注册，支持邮箱、验证码、代理与临时邮箱通道
- **支付链路**：创建 0 元 Stripe Checkout，进入 PayPal 支付流程并判定成功/失败
- **成品链路**：支付成功后继续拉取 OAuth 协议 token，写入 MySQL 成品库并提供下载

> ⚠️ 本项目涉及自动化注册、模拟支付、反指纹、风控判断等技术，请仅在符合目标平台条款和所在地法律法规的前提下使用。

---

## 真实流程

从代码实现看，主流程并不是“日本免费渠道”，而是固定为以下路径：

1. 注册 OpenAI 账号
2. 创建 **0 元** Stripe 订单
3. 跳转 PayPal 做支付占位
4. 支付成功后重新登录并提取 OAuth token
5. 将 token / 成品文件写入 MySQL
6. 通过后台或 CDK 完成出库 / 下载

代码里可以直接看到：
- 账单国家默认是 `US`
- 订单金额校验按 `USD0.00` / `USD0`
- 支付通道主要是 `Stripe + PayPal`

---

## 核心功能

### 1. 自动注册
- 支持 `register_openai.js` 的独立注册子进程
- 支持临时邮箱、邮箱池、IMAP 取码
- 支持注册进度映射到任务日志

### 2. 自动支付
- `index.js` 负责 Stripe Hosted Checkout + PayPal 自动化
- 支持金额校验、页面重试、风控识别、支付失败分类
- 支持代理、手机、银行卡等运行时资产占用与回收

### 3. OAuth 协议提取
- `oauth_login.js` 在支付成功后再次登录，提取协议 token
- 输出 `sub2api` / `cpa` 等成品文件
- 支持从邮箱中自动抓取验证码

### 4. 后台管理
- 任务管理
- CDK 管理
- 资产池管理
- 系统配置
- 运行日志
- 邮箱消息查看

### 5. 成品与 CDK
- 支持成品号入库、导出、下载
- 支持自助 CDK 激活流程
- 支持成品 CDK 兑换与状态查询

---

## 架构

```mermaid
flowchart TD
    A[server.js Express 入口] --> B[product_activator.js 任务调度]
    A --> C[public/admin.html 后台界面]
    B --> D[register_openai.js 注册子进程]
    B --> E[index.js 支付子进程]
    B --> F[oauth_login.js 协议提取子进程]
    E --> G[Stripe + PayPal]
    F --> H[邮箱验证码 / OAuth token]
    B --> I[MySQL 资产池 / 任务 / 成品 / CDK]
```

### 任务分段

1. `register_openai.js`：注册账号，拿到 `access_token`
2. `index.js`：创建 0 元订单并完成支付流程
3. `oauth_login.js`：支付成功后再次登录，提取协议 token
4. `mysql-store.js`：把结果写入数据库
5. `public/admin.html`：后台查看任务、日志、资产、CDK

---

## 目录结构

```text
.
├── server.js                # Express 入口、REST API、WebSocket 推送
├── product_activator.js     # 任务调度、重试、资产管理、子进程编排
├── register_openai.js       # OpenAI 注册流程
├── index.js                 # Stripe + PayPal 支付流程
├── oauth_login.js           # 支付后二次登录，提取 refresh_token
├── chatgpt.js               # Checkout / order API 客户端
├── inbox-email.js           # 临时邮箱 API 适配
├── pool-email-imap.js       # Outlook IMAP / XOAUTH2 邮箱池
├── imap-auth.js             # IMAP 鉴权与 token 缓存
├── mysql-store.js           # MySQL CRUD、资产锁、成品、CDK
├── mysql-schema.sql         # 初始化表结构
├── runtime-log.js           # 内存日志与 WebSocket 广播
├── codex-verify.js          # Codex 账号可用性校验
├── token-validation.js      # JWT / access token 校验
├── public/
│   ├── admin.html           # 后台单页应用
│   ├── admin-login.html     # 后台登录页
│   └── index.html           # 前台兑换页
├── docs/
│   ├── images/
│   └── CORE_FUNCTIONS_AND_IMPLEMENTATION.md
├── mail-gateway/            # 自建邮件网关
├── scripts/                 # 烟雾测试与辅助脚本
├── .env.example
├── API_DOC.md
└── package.json
```

---

## 环境要求

- Node.js `>= 20`
- MySQL `8.0+`
- Playwright Chromium
- 可用代理服务
- 可用邮箱通道（临时邮箱、IMAP 邮箱池或自建 mail-gateway）

---

## 快速开始

### 1. 安装依赖

```bash
npm install
npx playwright install chromium
```

### 2. 初始化数据库

```bash
mysql -uroot -p -e "CREATE DATABASE plus_papay CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
```

### 3. 配置环境变量

```bash
cp .env.example .env
```

至少确认这些项：

```env
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your-password
DB_NAME=plus_papay
ADMIN_PASSWORD=your-admin-password
PROXY=http://user:pass@host:port
```

如果你要启用邮箱网关，再补充：

```env
IMAP_API_BASE=http://127.0.0.1:4010
IMAP_ADMIN_PASSWORD=your-gateway-password
MAIL_GATEWAY_ADMIN_PASSWORD=your-gateway-password
MAIL_GATEWAY_IMAP_HOST=imap.example.com
MAIL_GATEWAY_IMAP_USER=user@example.com
MAIL_GATEWAY_IMAP_PASSWORD=app-password
```

### 4. 启动服务

```bash
# 可选：先启动邮件网关
npm run start:mail-gateway

# 再启动主服务
npm start
```

启动成功后访问：
- `http://localhost:3000/admin`：后台管理
- `http://localhost:3000/`：前台页面

---

## 第一次跑通建议

1. 打开后台登录页，使用 `ADMIN_PASSWORD` 登录
2. 在系统配置里确认代理、邮箱、并发参数
3. 导入手机号、银行卡、邮箱池等运行时资产
4. 先跑一个单任务，观察任务日志和成品入库
5. 再考虑批量任务

---

## 后台能力

### 任务管理
- 创建批量任务
- 查看实时进度
- 查看日志和状态
- 删除任务记录

### CDK 管理
- 生成 CDK
- 导入 CDK
- 查询 CDK 状态
- 下载对应成品文件

### 资产池
- 手机号
- 银行卡
- 邮箱池
- 代理配置

### 系统配置
- 并发控制
- 维护模式
- 邮箱通道
- 代理池
- 管理员密码

### 运行日志
- 实时滚动日志
- 支持按 `jobKey` 筛选
- 支持清空日志

---

## API 文档

完整接口文档请看：
- [`API_DOC.md`](API_DOC.md)

当前项目里常见的接口包括：
- `GET /api/health`
- `GET /api/health/ready`
- `POST /api/admin/login`
- `GET /api/admin/data`
- `POST /api/admin/products/generate`
- `POST /api/admin/codex/register`
- `POST /api/redeem-product`
- `POST /api/run-process`
- `GET /api/cdk/query`
- `GET /api/cdk/download`

---

## mail-gateway

`mail-gateway/` 是一个可选的自建邮件中转服务，用来接收和查询验证码邮件。

详细说明见：
- [`mail-gateway/README.md`](mail-gateway/README.md)

---

## 测试

```bash
npm run test:smoke
npm run test:smoke:ready
```

如果你只是改文档，也可以只做最小校验：

```bash
node -e "require('./server'); console.log('ok')"
```

---

## 已知事项

- 这是一个偏自动化、偏实验性的项目，不是通用 SaaS
- 支付链路依赖外部平台行为，稳定性会受风控和页面变化影响
- 代码里默认账单地区是 `US`
- 邮箱、代理、手机号、银行卡都需要你自己准备或接入现有池子

---

## 相关文档

- [`API_DOC.md`](API_DOC.md)
- [`docs/CORE_FUNCTIONS_AND_IMPLEMENTATION.md`](docs/CORE_FUNCTIONS_AND_IMPLEMENTATION.md)
- [`mail-gateway/README.md`](mail-gateway/README.md)

---

## 许可证

MIT
