'use strict';

const path = require('path');
const { DatabaseSync } = require('node:sqlite');

function normalizeEmail(value) {
    return String(value || '').trim().toLowerCase();
}

function toIsoDate(value) {
    if (!value) {
        return new Date().toISOString();
    }
    if (value instanceof Date) {
        return value.toISOString();
    }
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
        return new Date().toISOString();
    }
    return date.toISOString();
}

function createMessageStore(options = {}) {
    const dbPath = options.dbPath || process.env.MAIL_GATEWAY_DB || path.join(__dirname, 'mail-gateway.sqlite');
    const db = new DatabaseSync(dbPath);

    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            source TEXT NOT NULL DEFAULT 'imap',
            source_id TEXT NOT NULL,
            message_id TEXT,
            target_email TEXT NOT NULL,
            service TEXT NOT NULL DEFAULT 'ChatGPT',
            subject TEXT NOT NULL DEFAULT '',
            code TEXT NOT NULL DEFAULT '',
            received_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            raw_from TEXT NOT NULL DEFAULT '',
            raw_to TEXT NOT NULL DEFAULT '',
            text_snippet TEXT NOT NULL DEFAULT '',
            UNIQUE(source, source_id)
        );

        CREATE INDEX IF NOT EXISTS idx_messages_target_email
            ON messages(target_email, received_at DESC);

        CREATE TABLE IF NOT EXISTS metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );
    `);

    const upsertStatement = db.prepare(`
        INSERT INTO messages (
            source,
            source_id,
            message_id,
            target_email,
            service,
            subject,
            code,
            received_at,
            created_at,
            updated_at,
            raw_from,
            raw_to,
            text_snippet
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(source, source_id) DO UPDATE SET
            message_id = excluded.message_id,
            target_email = excluded.target_email,
            service = excluded.service,
            subject = excluded.subject,
            code = excluded.code,
            received_at = excluded.received_at,
            updated_at = excluded.updated_at,
            raw_from = excluded.raw_from,
            raw_to = excluded.raw_to,
            text_snippet = excluded.text_snippet
    `);

    const listStatement = db.prepare(`
        SELECT
            id,
            source,
            source_id AS sourceId,
            message_id AS messageId,
            target_email AS targetEmail,
            service,
            subject,
            code,
            received_at AS receivedAt,
            created_at AS createdAt,
            updated_at AS updatedAt,
            raw_from AS rawFrom,
            raw_to AS rawTo,
            text_snippet AS textSnippet
        FROM messages
        ORDER BY datetime(received_at) DESC, id DESC
        LIMIT ?
    `);

    const getMetaStatement = db.prepare('SELECT value FROM metadata WHERE key = ?');
    const setMetaStatement = db.prepare(`
        INSERT INTO metadata (key, value)
        VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    return {
        dbPath,

        upsertMessage(message) {
            const now = new Date().toISOString();
            const source = String(message.source || 'imap').trim() || 'imap';
            const sourceId = String(message.sourceId || message.uid || message.messageId || '').trim();
            const targetEmail = normalizeEmail(message.targetEmail);

            if (!sourceId) {
                throw new Error('mail gateway message missing sourceId');
            }
            if (!targetEmail) {
                throw new Error('mail gateway message missing targetEmail');
            }

            upsertStatement.run(
                source,
                sourceId,
                String(message.messageId || ''),
                targetEmail,
                String(message.service || 'ChatGPT'),
                String(message.subject || ''),
                String(message.code || '').trim(),
                toIsoDate(message.receivedAt || message.date),
                toIsoDate(message.createdAt || now),
                now,
                String(message.rawFrom || ''),
                String(message.rawTo || ''),
                String(message.textSnippet || '').replace(/\s+/g, ' ').trim().slice(0, 500)
            );
        },

        listMessages(limit = 15) {
            const safeLimit = Math.max(1, Math.min(Number(limit) || 15, 200));
            return listStatement.all(safeLimit);
        },

        getMeta(key, fallback = '') {
            const row = getMetaStatement.get(String(key));
            return row ? String(row.value || '') : fallback;
        },

        setMeta(key, value) {
            setMetaStatement.run(String(key), String(value));
        },

        close() {
            db.close();
        }
    };
}

module.exports = {
    createMessageStore,
    normalizeEmail,
    toIsoDate
};
