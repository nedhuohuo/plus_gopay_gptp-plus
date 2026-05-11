'use strict';

function decodeJwtPart(part) {
    const normalized = String(part || '').replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - normalized.length % 4) % 4), '=');
    return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

function validateAccessToken(token) {
    const value = String(token || '').trim();
    if (!value) {
        return { valid: false, message: '缺少 AccessToken' };
    }

    const parts = value.split('.');
    if (parts.length !== 3 || parts.some((item) => !item)) {
        return { valid: false, message: '该 Token 不合法：格式错误' };
    }

    let header;
    let payload;
    try {
        header = decodeJwtPart(parts[0]);
        payload = decodeJwtPart(parts[1]);
    } catch (_) {
        return { valid: false, message: '该 Token 不合法：无法解析' };
    }

    if (header.typ !== 'JWT') {
        return { valid: false, message: '该 Token 不合法：类型错误' };
    }

    if (header.alg !== 'RS256') {
        return { valid: false, message: '该 Token 不合法：算法错误' };
    }

    if (payload.iss !== 'https://auth.openai.com') {
        return { valid: false, message: '该 Token 不合法：签发方错误' };
    }

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud].filter(Boolean);
    if (!audiences.includes('https://api.openai.com/v1')) {
        return { valid: false, message: '该 Token 不合法：aud 不匹配' };
    }

    const authInfo = payload['https://api.openai.com/auth'];
    if (!authInfo || !authInfo.chatgpt_account_id || !authInfo.chatgpt_user_id) {
        return { valid: false, message: '该 Token 不合法：缺少账户信息' };
    }

    const scopes = Array.isArray(payload.scp) ? payload.scp : [];
    if (!scopes.includes('model.request')) {
        return { valid: false, message: '该 Token 不合法：缺少 model.request 权限' };
    }

    const exp = Number(payload.exp || 0);
    const now = Math.floor(Date.now() / 1000);
    if (!exp || !Number.isFinite(exp)) {
        return { valid: false, message: '该 Token 不合法：缺少过期时间' };
    }
    if (exp <= now) {
        return { valid: false, message: '该 Token 已过期' };
    }

    return { valid: true };
}

/** ChatGPT Web Session access_token → sub2api 单账号结构（无 refresh_token） */
function buildSub2apiSessionAccountEntry(email, accessToken) {
    const parts = String(accessToken || '').split('.');
    let payload = {};
    try {
        payload = parts.length >= 2 ? decodeJwtPart(parts[1]) : {};
    } catch (_) {
        payload = {};
    }
    const authInfo = payload['https://api.openai.com/auth'] || {};
    const exp = Number(payload.exp || 0);
    const now = Math.floor(Date.now() / 1000);
    return {
        name: String(email || '').trim(),
        platform: 'openai',
        type: 'session',
        credentials: {
            access_token: accessToken,
            chatgpt_account_id: authInfo.chatgpt_account_id || '',
            chatgpt_user_id: authInfo.chatgpt_user_id || '',
            expires_at: exp,
            expires_in: Math.max(0, exp - now),
            organization_id: '',
            refresh_token: ''
        },
        extra: {
            email: String(email || '').trim()
        },
        concurrency: 10,
        priority: 1,
        rate_multiplier: 1,
        auto_pause_on_expired: true,
        plan_type: authInfo.chatgpt_plan_type || 'free'
    };
}

function buildCpaPayloadFromSession(email, accessToken) {
    const parts = String(accessToken || '').split('.');
    let payload = {};
    try {
        payload = parts.length >= 2 ? decodeJwtPart(parts[1]) : {};
    } catch (_) {
        payload = {};
    }
    const authInfo = payload['https://api.openai.com/auth'] || {};
    const expSec = Number(payload.exp || 0);
    const expiredIso = expSec > 0 ? new Date(expSec * 1000).toISOString() : '';
    return {
        type: 'codex',
        email: String(email || '').trim(),
        expired: expiredIso,
        id_token: '',
        account_id: authInfo.chatgpt_account_id || '',
        access_token: accessToken,
        last_refresh: new Date().toISOString(),
        refresh_token: ''
    };
}

module.exports = {
    decodeJwtPart,
    validateAccessToken,
    buildSub2apiSessionAccountEntry,
    buildCpaPayloadFromSession
};
