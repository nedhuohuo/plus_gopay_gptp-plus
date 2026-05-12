# API 接口文档

> Base URL: `http://localhost:3000`（以实际部署地址为准）
>
> 说明：本文档以当前仓库 `server.js` 的真实路由为准。若代码和历史说明存在出入，请以代码为准。

---

## 概览

- `GET /api/health`：存活检查
- `GET /api/health/ready`：就绪检查
- `POST /api/admin/login`：管理员登录
- `GET /api/admin/data`：后台总览数据
- `POST /api/redeem-product`：成品兑换入口
- `POST /api/run-process`：自助流程入口
- `GET /api/cdk/query`：查询 CDK
- `GET /api/cdk/download`：下载成品文件

---

## 1. 健康检查

### 1.1 存活检查

**GET** `/api/health`

不访问数据库，用于基础存活探测。

#### 响应示例

```json
{
  "ok": true,
  "service": "plus-papay",
  "uptimeSec": 1234,
  "ts": "2026-05-11T00:00:00.000Z"
}
```

---

### 1.2 就绪检查

**GET** `/api/health/ready`

用于检查数据库是否可用，会执行 `ensureReady`。

#### 成功响应

```json
{
  "ok": true,
  "ready": true,
  "database": "connected",
  "ts": "2026-05-11T00:00:00.000Z"
}
```

#### 失败响应

```json
{
  "ok": false,
  "ready": false,
  "database": "disconnected",
  "message": "数据库不可用",
  "ts": "2026-05-11T00:00:00.000Z"
}
```

---

## 2. 管理员接口

> 这类接口通常需要后台登录后的 `Bearer` Token。

### 2.1 管理员登录

**POST** `/api/admin/login`

#### 请求体

```json
{
  "password": "your-admin-password"
}
```

#### 成功响应

```json
{
  "success": true,
  "token": "BearerToken"
}
```

---

### 2.2 管理员会话

**GET** `/api/admin/session`

用于检查当前会话是否需要刷新 token。

#### 成功响应

```json
{
  "success": true,
  "refreshed": false,
  "token": null,
  "expiresAt": 0,
  "issuedAt": 0,
  "permissions": []
}
```

---

### 2.3 后台总览数据

**GET** `/api/admin/data`

返回后台仪表盘所需的聚合数据。

---

### 2.4 运行日志

**GET** `/api/admin/runtime-logs`

获取运行日志。

**POST** `/api/admin/runtime-logs/clear`

清空运行日志。

---

### 2.5 代理测试

**POST** `/api/admin/proxy/test`

用于测试代理连通性。

---

### 2.6 邮箱池

**GET** `/api/admin/pool-emails`

获取邮箱池列表。

**POST** `/api/admin/pool-emails/import`

批量导入邮箱池。

#### 请求体

```json
{
  "text": "email@example.com,password,clientId,refreshToken"
}
```

**DELETE** `/api/admin/pool-emails/:id`

删除邮箱池记录。

**GET** `/api/admin/pool-emails/:id/messages`

拉取某个邮箱的邮件内容。

**GET** `/api/admin/pool-emails/lookup?email=xxx@example.com`

按邮箱查询状态：是否存在、是否已注册、是否可用。

---

### 2.7 邮箱注册预检

**POST** `/api/admin/register/preview`

在开始注册前预判该邮箱是否已注册、是否可继续使用。

#### 请求体

```json
{
  "email": "xxx@example.com"
}
```

#### 可能响应

- `200`：邮箱可继续注册
- `409`：邮箱已注册或已停用

---

### 2.8 Codex 批量注册

**POST** `/api/admin/codex/register`

后台异步批量注册 Codex 账号。

#### 请求体

```json
{
  "count": 10,
  "workerCount": 2
}
```

---

### 2.9 Codex 一键 Access Token

**POST** `/api/admin/codex/access-token`

用于批量或单次获取 Codex Access Token。

---

### 2.10 商品管理

**GET** `/api/admin/products`

查询成品列表。

**DELETE** `/api/admin/products/:id`

删除成品记录。

**PUT** `/api/admin/products/:id/status`

修改成品状态。

**POST** `/api/admin/products/generate`

后台批量生成成品。

**POST** `/api/admin/products/resume`

恢复中断的批次任务。

**POST** `/api/admin/products/export`

导出成品文件。

**GET** `/api/admin/products/:id/export`

下载单个成品文件。

---

### 2.11 CDK 管理

**GET** `/api/admin/cdks`

查询 CDK 列表。

**POST** `/api/admin/cdks/generate`

批量生成 CDK。

**POST** `/api/admin/cdks/import`

批量导入 CDK。

**POST** `/api/admin/cdks/:cdk/ship`

标记 CDK 已出货。

**DELETE** `/api/admin/cdks/:cdk`

删除 CDK。

---

### 2.12 系统配置

**POST** `/api/admin/config`

修改系统配置。

**POST** `/api/admin/change-password`

修改管理员密码。

---

## 3. 前台与兑换接口

### 3.1 验证 CDK

**POST** `/api/verify-cdk`

验证 CDK 是否有效。

#### 请求体

```json
{
  "cdk": "CDK-XXXXX"
}
```

---

### 3.2 查询 CDK

**GET** `/api/cdk/query?cdk=XXX`

查询 CDK 当前状态与关联信息。

---

### 3.3 下载 CDK 成品

**GET** `/api/cdk/download?cdk=XXX&kind=sub2api|cpa`

下载对应成品文件。

---

### 3.4 成品兑换

**POST** `/api/redeem-product`

输入成品 CDK 后触发完整注册 / 支付 / 协议提取流程。

#### 请求体

```json
{
  "cdk": "CDK-XXXXX"
}
```

---

### 3.5 自助流程

**POST** `/api/run-process`

自助激活流程入口，通常用于带 token 的激活操作。

#### 请求体

```json
{
  "token": "access-token",
  "cdk": "SELF-XXXXX"
}
```

---

## 4. WebSocket

### 4.1 连接

当前项目支持任务级 WebSocket 订阅，用于推送任务状态和进度。

### 4.2 常见消息类型

- `task_update`
- `progress`
- `status`

### 4.3 订阅内容

通常需要传入 `jobKey`，服务端会按任务推送日志和状态。

---

## 5. 典型调用顺序

1. `GET /api/health/ready`
2. `POST /api/admin/login`
3. `GET /api/admin/data`
4. `POST /api/admin/products/generate` 或 `POST /api/redeem-product`
5. 通过 WebSocket 监听任务进度
6. 成品完成后调用 `GET /api/cdk/query` / `GET /api/cdk/download`

---

## 6. 备注

- `README.md` 描述的是整体系统视角
- `API_DOC.md` 只列当前仓库里实际存在或历史保留的路由
- 若接口名称有变化，以 `server.js` 为准
