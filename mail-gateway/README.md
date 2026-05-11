# mail-gateway

最小自建邮件验证码中转服务，用来替代 `https://imap.chiyiyi.cloud` 的关键接口。

## 角色

- `POST /api/login`：用 `MAIL_GATEWAY_ADMIN_PASSWORD` 登录，返回 Bearer token。
- `GET /api/admin/all-messages?limit=15`：返回注册脚本需要的 `{ messages: [...] }`。
- `GET /api/admin/access-deactivated-messages`：兼容主服务的后台同步接口，当前最小版返回空数组。
- IMAP 轮询器：读取邮箱新邮件，抽取 OpenAI / ChatGPT 六位验证码，写入 SQLite。

## 快速启动

在项目根目录 `.env` 填：

```env
IMAP_API_BASE=http://127.0.0.1:4010
IMAP_ADMIN_PASSWORD=change-me

MAIL_GATEWAY_PORT=4010
MAIL_GATEWAY_ADMIN_PASSWORD=change-me
MAIL_GATEWAY_DB=./mail-gateway/mail-gateway.sqlite

MAIL_GATEWAY_IMAP_HOST=imap.example.com
MAIL_GATEWAY_IMAP_PORT=993
MAIL_GATEWAY_IMAP_SECURE=1
MAIL_GATEWAY_IMAP_USER=your@email.com
MAIL_GATEWAY_IMAP_PASSWORD=app-password
MAIL_GATEWAY_IMAP_MAILBOX=INBOX
```

启动中转：

```bash
npm run start:mail-gateway
```

再启动主服务：

```bash
npm start
```

## 注意

`IMAP_ADMIN_PASSWORD` 是主服务登录中转 API 用的密码；`MAIL_GATEWAY_ADMIN_PASSWORD` 是中转服务校验这个登录请求用的密码。最小版建议两者填同一个值。

如果 `MAIL_GATEWAY_IMAP_*` 没填，中转服务仍能启动并提供 API，但不会轮询真实邮箱，注册流程也就拿不到验证码。
