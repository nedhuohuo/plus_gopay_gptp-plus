'use strict';

const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');

function truthyEnv(value, fallback = false) {
    if (value === undefined || value === null || value === '') {
        return fallback;
    }
    return /^(1|true|yes|on)$/i.test(String(value));
}

function formatAddressList(addresses) {
    const list = Array.isArray(addresses?.value) ? addresses.value : [];
    return list
        .map((item) => String(item.address || item.name || '').trim())
        .filter(Boolean)
        .join(', ');
}

function firstAddress(addresses) {
    const list = Array.isArray(addresses?.value) ? addresses.value : [];
    const found = list.find((item) => String(item.address || '').trim());
    return found ? String(found.address).trim().toLowerCase() : '';
}

function stripHtml(html) {
    return String(html || '')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code)))
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/\s+/g, ' ')
        .trim();
}

function extractOpenAiVerificationCode(message) {
    const subject = String(message?.subject || '');
    const body = `${message?.text || ''} ${stripHtml(message?.html || '')}`;
    const content = `${subject} ${body}`.replace(/\s+/g, ' ').trim();
    const lower = content.toLowerCase();

    if (!/(openai|chatgpt|verification|verify|code|验证码)/i.test(content)) {
        return '';
    }

    const contextual = content.match(/(?:code|验证码|verification code|verify)[^\d]{0,80}(\d{6})(?!\d)/i);
    if (contextual) {
        return contextual[1];
    }

    const fallback = lower.includes('openai') || lower.includes('chatgpt') || lower.includes('verification')
        ? content.match(/(?<!\d)(\d{6})(?!\d)/)
        : null;
    return fallback ? fallback[1] : '';
}

function buildMessageRecord(parsed, uid, fallbackEmail) {
    const text = String(parsed.text || stripHtml(parsed.html) || '');
    const targetEmail = firstAddress(parsed.to)
        || firstAddress(parsed.deliveredTo)
        || firstAddress(parsed.envelopeTo)
        || String(fallbackEmail || '').trim().toLowerCase();

    return {
        source: 'imap',
        sourceId: String(uid || parsed.messageId || `${targetEmail}:${parsed.date || Date.now()}`),
        messageId: parsed.messageId || '',
        targetEmail,
        service: 'ChatGPT',
        subject: parsed.subject || '',
        code: extractOpenAiVerificationCode({
            subject: parsed.subject,
            text,
            html: parsed.html
        }),
        receivedAt: parsed.date || new Date(),
        rawFrom: formatAddressList(parsed.from),
        rawTo: formatAddressList(parsed.to),
        textSnippet: text
    };
}

function buildImapConfig(env = process.env) {
    const host = String(env.MAIL_GATEWAY_IMAP_HOST || '').trim();
    const user = String(env.MAIL_GATEWAY_IMAP_USER || '').trim();
    const pass = String(env.MAIL_GATEWAY_IMAP_PASSWORD || '').trim();

    if (!host || !user || !pass) {
        return null;
    }

    return {
        host,
        port: Number(env.MAIL_GATEWAY_IMAP_PORT || 993),
        secure: truthyEnv(env.MAIL_GATEWAY_IMAP_SECURE, true),
        auth: {
            user,
            pass
        },
        mailbox: String(env.MAIL_GATEWAY_IMAP_MAILBOX || 'INBOX').trim() || 'INBOX',
        fallbackEmail: String(env.MAIL_GATEWAY_TARGET_EMAIL || user).trim().toLowerCase()
    };
}

async function pollImapOnce(options) {
    const store = options.store;
    const config = options.config || buildImapConfig(options.env);
    if (!config) {
        return { skipped: true, reason: 'missing imap config' };
    }

    const client = new ImapFlow({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: config.auth,
        logger: false
    });

    await client.connect();
    let lock;
    let processed = 0;
    let lastUid = Number(store.getMeta('imap_last_uid', '0')) || 0;
    let newestUid = lastUid;

    try {
        lock = await client.getMailboxLock(config.mailbox);
        const mailboxExists = Number(client.mailbox?.exists || 0);
        if (!mailboxExists) {
            return { skipped: false, processed: 0, lastUid };
        }

        const startSeq = Math.max(1, mailboxExists - 49);
        for await (const message of client.fetch(`${startSeq}:*`, { uid: true, source: true, envelope: true })) {
            const uid = Number(message.uid || 0);
            if (uid && uid <= lastUid) {
                continue;
            }

            const parsed = await simpleParser(message.source);
            const record = buildMessageRecord(parsed, uid, config.fallbackEmail);
            if (record.targetEmail) {
                store.upsertMessage(record);
                processed += 1;
            }
            if (uid > newestUid) {
                newestUid = uid;
            }
        }

        if (newestUid > lastUid) {
            store.setMeta('imap_last_uid', String(newestUid));
        }

        return { skipped: false, processed, lastUid: newestUid };
    } finally {
        if (lock) {
            lock.release();
        }
        await client.logout().catch(() => {});
    }
}

function createImapPoller(options) {
    const store = options.store;
    const intervalMs = Number(options.intervalMs || process.env.MAIL_GATEWAY_POLL_INTERVAL_MS || 15000);
    let timer = null;
    let running = false;
    let stopped = true;

    async function tick() {
        if (running || stopped) {
            return;
        }

        running = true;
        try {
            const result = await pollImapOnce({ store, env: options.env || process.env });
            if (result.skipped) {
                console.warn('📨 [mail-gateway] IMAP 配置不完整，暂不轮询邮箱');
                stopped = true;
                return;
            }
            if (result.processed) {
                console.log(`📨 [mail-gateway] 已同步 ${result.processed} 封邮件`);
            }
        } catch (error) {
            console.error(`❌ [mail-gateway] IMAP 轮询失败: ${error.message}`);
        } finally {
            running = false;
            if (!stopped) {
                timer = setTimeout(tick, intervalMs);
            }
        }
    }

    return {
        start() {
            if (!stopped) {
                return;
            }
            stopped = false;
            tick();
        },

        stop() {
            stopped = true;
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
        },

        pollOnce() {
            return pollImapOnce({ store, env: options.env || process.env });
        }
    };
}

module.exports = {
    buildImapConfig,
    buildMessageRecord,
    createImapPoller,
    extractOpenAiVerificationCode,
    pollImapOnce,
    stripHtml
};
