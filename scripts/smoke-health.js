#!/usr/bin/env node
/**
 * 最小 smoke：对运行中的服务发起 HTTP 健康检查。
 *
 * 用法：
 *   npm run test:smoke          # 仅 GET /api/health（不连库）
 *   npm run test:smoke:ready   # 再测 GET /api/health/ready（需 MySQL）
 *
 * 环境：SMOKE_BASE（默认 http://127.0.0.1:$PORT）
 */
const http = require('http');
const https = require('https');

const base = (process.env.SMOKE_BASE || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(
    /\/$/,
    ''
);
const withReady = process.argv.includes('--ready');
const paths = withReady ? ['/api/health', '/api/health/ready'] : ['/api/health'];

function fetchJson(url) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith('https:') ? https : http;
        client
            .get(url, (res) => {
                let body = '';
                res.on('data', (c) => {
                    body += c;
                });
                res.on('end', () => {
                    resolve({ status: res.statusCode || 0, body });
                });
            })
            .on('error', reject);
    });
}

(async () => {
    try {
        for (const p of paths) {
            const url = `${base}${p}`;
            const r = await fetchJson(url);
            if (r.status !== 200) {
                console.error(`[smoke] FAIL ${url} HTTP ${r.status}\n${r.body.slice(0, 500)}`);
                process.exit(1);
            }
            console.log(`[smoke] OK ${url} HTTP ${r.status}`);
        }
    } catch (e) {
        console.error('[smoke] ERROR', e.message || e);
        console.error('[smoke] 请确认服务已启动：npm start（且 .env 中 DB 配置正确后再跑 test:smoke:ready）');
        process.exit(1);
    }
})();
