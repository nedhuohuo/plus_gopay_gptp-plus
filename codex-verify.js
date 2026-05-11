'use strict';

const axios = require('axios');
const { validateAccessToken } = require('./token-validation');

const CHATGPT_ORIGIN = 'https://chatgpt.com';

/**
 * 用 ChatGPT 会话 access_token 探测 Codex / ChatGPT 后端是否接受该凭证。
 * 优先命中 Codex 专用路径；若返回 404（路径变更）则降级校验通用 /backend-api/me。
 * 设置 SKIP_CODEX_VERIFY=1 可跳过（仅建议调试环境）。
 */
async function verifyCodexCloudEligibility(accessToken) {
    if (String(process.env.SKIP_CODEX_VERIFY || '').trim() === '1') {
        return { ok: true, skipped: true };
    }

    const formatCheck = validateAccessToken(accessToken);
    if (!formatCheck.valid) {
        return { ok: false, message: formatCheck.message };
    }

    const headers = {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
    };

    let lastStatus = 0;

    try {
        const codexRes = await axios.get(`${CHATGPT_ORIGIN}/backend-api/codex/models`, {
            headers,
            timeout: 25000,
            validateStatus: () => true
        });
        lastStatus = codexRes.status;
        if (codexRes.status === 200) {
            return { ok: true, checkedPath: '/backend-api/codex/models' };
        }
        if (codexRes.status === 401 || codexRes.status === 403) {
            return {
                ok: false,
                message: `Codex 接口拒绝访问（HTTP ${codexRes.status}），账号可能无 Codex 资格或未开通`,
                checkedPath: '/backend-api/codex/models'
            };
        }
    } catch (e) {
        lastStatus = e.response?.status || lastStatus;
    }

    try {
        const meRes = await axios.get(`${CHATGPT_ORIGIN}/backend-api/me`, {
            headers,
            timeout: 25000,
            validateStatus: () => true
        });
        lastStatus = meRes.status;
        if (meRes.status === 200) {
            return {
                ok: true,
                checkedPath: '/backend-api/me',
                downgradeNote: 'Codex models 校验未返回 200，已降级为 ChatGPT 会话可用性校验（建议人工确认 Codex 权限）'
            };
        }
        if (meRes.status === 401 || meRes.status === 403) {
            return {
                ok: false,
                message: `ChatGPT 会话校验失败（HTTP ${meRes.status}），Token 可能无效或已失效`,
                checkedPath: '/backend-api/me'
            };
        }
    } catch (e) {
        lastStatus = e.response?.status || lastStatus;
    }

    return {
        ok: false,
        message: `无法完成 Codex/ChatGPT 可用性校验（最近 HTTP ${lastStatus || 'N/A'}），请检查网络、代理或稍后重试`
    };
}

module.exports = { verifyCodexCloudEligibility };
