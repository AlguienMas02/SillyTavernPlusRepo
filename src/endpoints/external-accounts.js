import fs from 'node:fs';
import path from 'node:path';

import express from 'express';
import fetch from 'node-fetch';
import { sync as writeFileAtomicSync } from 'write-file-atomic';

import { SecretManager, SECRET_KEYS } from './secrets.js';

export const EXTERNAL_ACCOUNTS_FILE = 'external-accounts.json';
const USER_AGENT = 'SillyTavern';
const REQUEST_TIMEOUT_MS = 15000;

export const EXTERNAL_PROVIDERS = {
    CHUB: 'chub',
    BOTBOORU: 'botbooru',
};

/**
 * Custom error class for external account operations.
 */
export class ExternalAccountError extends Error {
    /**
     * @param {string} message Error message
     * @param {object} [options] Error options
     * @param {number} [options.statusCode=400] HTTP status code
     * @param {string} [options.code='EXTERNAL_ACCOUNT_ERROR'] Machine-readable error code
     * @param {boolean} [options.expired=false] Whether the session/token is expired or invalid
     */
    constructor(message, { statusCode = 400, code = 'EXTERNAL_ACCOUNT_ERROR', expired = false } = {}) {
        super(message);
        this.name = 'ExternalAccountError';
        this.statusCode = statusCode;
        this.code = code;
        this.expired = expired;
    }
}

/**
 * Performs a fetch request with an AbortController timeout.
 * @param {string} url Request URL
 * @param {import('node-fetch').RequestInit} [options] Fetch options
 * @param {number} [timeoutMs] Timeout in milliseconds
 * @returns {Promise<import('node-fetch').Response>} Fetch response
 */
async function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await fetch(url, {
            ...options,
            signal: controller.signal,
        });
    } catch (error) {
        if (error?.name === 'AbortError') {
            throw new ExternalAccountError('The remote service timed out. Please try again.', {
                statusCode: 504,
                code: 'UPSTREAM_TIMEOUT',
            });
        }
        throw new ExternalAccountError(`Could not reach the remote service: ${error?.message || 'Network error'}`, {
            statusCode: 503,
            code: 'UPSTREAM_UNAVAILABLE',
        });
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Safely parses a fetch response as JSON while retaining raw text.
 * @param {import('node-fetch').Response} response Fetch response
 * @returns {Promise<{ json: any, text: string }>} Parsed JSON (or null) and raw text
 */
async function parseJsonSafe(response) {
    const text = await response.text();
    if (!text) {
        return { json: null, text: '' };
    }

    try {
        return { json: JSON.parse(text), text };
    } catch {
        return { json: null, text };
    }
}

/**
 * Extracts a concise human-readable error message from an upstream response.
 * @param {any} json Parsed JSON response
 * @param {string} text Raw response text
 * @param {string} fallback Fallback message
 * @returns {string} Error message
 */
function extractUpstreamError(json, text, fallback) {
    const candidate =
        json?.error?.message
        || (typeof json?.error === 'string' ? json.error : '')
        || (typeof json?.detail === 'string' ? json.detail : '')
        || (typeof json?.message === 'string' ? json.message : '');

    if (candidate && typeof candidate === 'string') {
        return candidate.trim().slice(0, 240);
    }

    if (json && typeof json === 'object') {
        return fallback;
    }

    if (text && !text.trim().startsWith('<')) {
        return text.trim().slice(0, 240);
    }

    return fallback;
}

/**
 * Normalizes a pasted token by trimming whitespace, surrounding quotes, and optional prefixes.
 * @param {string} rawToken Raw token input
 * @param {string[]} prefixes Prefixes to strip (case-insensitive)
 * @returns {string} Normalized token
 */
function normalizeToken(rawToken, prefixes = []) {
    let token = String(rawToken || '').trim();
    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith('\'') && token.endsWith('\''))) {
        token = token.slice(1, -1).trim();
    }

    for (const prefix of prefixes) {
        if (token.toLowerCase().startsWith(prefix.toLowerCase())) {
            token = token.slice(prefix.length).trim();
        }
    }

    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith('\'') && token.endsWith('\''))) {
        token = token.slice(1, -1).trim();
    }

    return token;
}

/**
 * Builds a Cookie header string from a node-fetch response's set-cookie headers.
 * @param {import('node-fetch').Response} response Fetch response
 * @returns {string} Cookie header value
 */
function extractCookieHeader(response) {
    const rawHeaders = typeof response.headers.raw === 'function' ? response.headers.raw() : null;
    const setCookies = rawHeaders?.['set-cookie'];
    if (!Array.isArray(setCookies) || setCookies.length === 0) {
        return '';
    }

    return setCookies
        .map(cookie => String(cookie).split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
}

/**
 * Throws a standardized ExternalAccountError for common HTTP failure statuses.
 * @param {import('node-fetch').Response} response Fetch response
 * @param {any} json Parsed JSON
 * @param {string} text Raw text
 * @param {string} providerLabel Display name of provider
 * @param {object} [options] Behavior overrides
 * @param {boolean} [options.isVerify=false] Whether this call is verifying an existing token
 */
function throwForUpstreamStatus(response, json, text, providerLabel, { isVerify = false } = {}) {
    if (response.status === 429) {
        throw new ExternalAccountError(`${providerLabel} is rate limiting requests. Please wait a moment and try again.`, {
            statusCode: 429,
            code: 'RATE_LIMITED',
        });
    }

    if (response.status >= 500) {
        throw new ExternalAccountError(`${providerLabel} is currently unavailable (HTTP ${response.status}). Please try again later.`, {
            statusCode: 503,
            code: 'UPSTREAM_UNAVAILABLE',
        });
    }

    if (response.status === 401 || response.status === 403) {
        if (isVerify) {
            throw new ExternalAccountError(`${providerLabel} session token is invalid or has expired.`, {
                statusCode: 401,
                code: 'TOKEN_EXPIRED',
                expired: true,
            });
        }
        const detail = extractUpstreamError(json, text, 'Invalid username/email or password.');
        throw new ExternalAccountError(detail, {
            statusCode: 401,
            code: 'INVALID_CREDENTIALS',
        });
    }

    const detail = extractUpstreamError(json, text, `${providerLabel} returned HTTP ${response.status}.`);
    throw new ExternalAccountError(detail, {
        statusCode: response.status >= 400 && response.status < 500 ? response.status : 502,
        code: 'UPSTREAM_ERROR',
    });
}

/**
 * Logs in to Chub.ai using email/username and password.
 * @param {string} identifier Username or email
 * @param {string} password Account password
 * @returns {Promise<{ token: string, username: string }>} Session token and username
 */
async function loginChub(identifier, password) {
    const csrfResponse = await fetchWithTimeout('https://gateway.chub.ai/authentication/token', {
        method: 'GET',
        headers: {
            'Accept': 'application/json',
            'User-Agent': USER_AGENT,
        },
    });

    const { json: csrfJson, text: csrfText } = await parseJsonSafe(csrfResponse);
    if (!csrfResponse.ok) {
        throwForUpstreamStatus(csrfResponse, csrfJson, csrfText, 'Chub.ai');
    }

    const csrfToken = csrfJson?.csrf_token;
    if (!csrfToken || typeof csrfToken !== 'string') {
        throw new ExternalAccountError('Chub.ai did not return a CSRF token. Please try again later.', {
            statusCode: 502,
            code: 'UPSTREAM_ERROR',
        });
    }

    const cookieHeader = extractCookieHeader(csrfResponse);
    const loginHeaders = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
    };
    if (cookieHeader) {
        loginHeaders['Cookie'] = cookieHeader;
    }

    const loginResponse = await fetchWithTimeout('https://gateway.chub.ai/authentication/login', {
        method: 'POST',
        headers: loginHeaders,
        body: JSON.stringify({
            csrf_token: csrfToken,
            email_or_username: identifier,
            password,
            redirect_url: 'https://chub.ai/login',
            is_mobile: 'false',
        }),
    });

    const { json: loginJson, text: loginText } = await parseJsonSafe(loginResponse);
    if (!loginResponse.ok) {
        const message = extractUpstreamError(loginJson, loginText, '');
        if (/oauth|google|github|apple|provider|no password/i.test(message)) {
            throw new ExternalAccountError(
                'This Chub.ai account uses OAuth (Google/GitHub/Apple) and has no password. Please switch to the "Direct Token" tab.',
                { statusCode: 400, code: 'OAUTH_ACCOUNT' },
            );
        }
        if (loginResponse.status === 400 || loginResponse.status === 401 || loginResponse.status === 403) {
            throw new ExternalAccountError(
                message || 'Invalid Chub.ai credentials. If you sign in with Google or GitHub, use the "Direct Token" tab instead.',
                { statusCode: 401, code: 'INVALID_CREDENTIALS' },
            );
        }
        throwForUpstreamStatus(loginResponse, loginJson, loginText, 'Chub.ai');
    }

    const samwiseToken = loginJson?.samwise;
    if (!samwiseToken || typeof samwiseToken !== 'string') {
        const message = extractUpstreamError(loginJson, loginText, '');
        throw new ExternalAccountError(
            message || 'Chub.ai login did not return a session token. If your account uses Google/GitHub login, use the "Direct Token" tab.',
            { statusCode: 401, code: 'INVALID_CREDENTIALS' },
        );
    }

    const username = String(loginJson?.username || identifier).trim();
    return { token: samwiseToken, username };
}

/**
 * Verifies a Chub.ai session token (URQL_TOKEN / samwise / CH-API-KEY).
 * @param {string} rawToken Token to verify
 * @returns {Promise<{ token: string, username: string }>} Normalized token and username
 */
async function verifyChub(rawToken) {
    const token = normalizeToken(rawToken, ['URQL_TOKEN=', 'samwise=']);
    if (!token) {
        throw new ExternalAccountError('Please enter a valid Chub.ai token.', {
            statusCode: 400,
            code: 'MISSING_TOKEN',
        });
    }

    const response = await fetchWithTimeout('https://gateway.chub.ai/api/account?tokens=true', {
        method: 'GET',
        headers: {
            'Accept': 'application/json',
            'User-Agent': USER_AGENT,
            'samwise': token,
            'CH-API-KEY': token,
        },
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        throwForUpstreamStatus(response, json, text, 'Chub.ai', { isVerify: true });
    }

    const numericId = typeof json?.id === 'number' ? json.id : Number(json?.id);
    const isAnonymousGuest =
        !json
        || json?.logged_in === false
        || json?.authenticated === false
        || (Number.isFinite(numericId) && numericId <= 0)
        || (json?.user_name === 'You' && !json?.email && !(numericId > 0));

    const username = String(
        json?.user_name
        || json?.username
        || json?.user?.username
        || json?.name
        || json?.email
        || '',
    ).trim();
    const hasIdentity = Boolean((Number.isFinite(numericId) && numericId > 0) || username || json?.git_id || json?.user?.id);

    if (isAnonymousGuest || !hasIdentity) {
        throw new ExternalAccountError('Chub.ai session token is invalid or has expired.', {
            statusCode: 401,
            code: 'TOKEN_EXPIRED',
            expired: true,
        });
    }

    return { token, username: username || 'Chub User' };
}

/**
 * Logs in to BotBooru using username/email and password.
 * @param {string} identifier Username or email
 * @param {string} password Account password
 * @returns {Promise<{ token: string, username: string }>} Bearer JWT and username
 */
async function loginBotBooru(identifier, password) {
    const body = new URLSearchParams({
        username: identifier,
        password,
    }).toString();

    const response = await fetchWithTimeout('https://botbooru.com/auth/token', {
        method: 'POST',
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': USER_AGENT,
            'X-Browser-Tag': 'SillyTavern',
        },
        body,
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        if (response.status === 400 || response.status === 401 || response.status === 403) {
            const detail = extractUpstreamError(json, text, 'Invalid BotBooru username/email or password.');
            throw new ExternalAccountError(detail, {
                statusCode: 401,
                code: 'INVALID_CREDENTIALS',
            });
        }
        throwForUpstreamStatus(response, json, text, 'BotBooru');
    }

    const accessToken = json?.access_token;
    if (!accessToken || typeof accessToken !== 'string') {
        throw new ExternalAccountError('BotBooru did not return an access token.', {
            statusCode: 502,
            code: 'UPSTREAM_ERROR',
        });
    }

    try {
        const verified = await verifyBotBooru(accessToken);
        return {
            token: verified.token,
            username: verified.username || identifier,
            externalUserId: verified.externalUserId ?? null,
        };
    } catch (error) {
        if (error instanceof ExternalAccountError && error.expired) {
            throw error;
        }
        return {
            token: accessToken,
            username: String(json?.username || identifier).trim(),
            externalUserId: json?.id ?? json?.user_id ?? null,
        };
    }
}

/**
 * Verifies a BotBooru Bearer JWT token.
 * @param {string} rawToken Token to verify
 * @returns {Promise<{ token: string, username: string, externalUserId: string | number | null }>} Normalized token, username, and external user id
 */
async function verifyBotBooru(rawToken) {
    const token = normalizeToken(rawToken, ['Bearer ', 'access_token=', 'token=']);
    if (!token) {
        throw new ExternalAccountError('Please enter a valid BotBooru token.', {
            statusCode: 400,
            code: 'MISSING_TOKEN',
        });
    }

    const response = await fetchWithTimeout('https://botbooru.com/auth/me', {
        method: 'GET',
        headers: {
            'Accept': 'application/json',
            'User-Agent': USER_AGENT,
            'Authorization': `Bearer ${token}`,
        },
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        throwForUpstreamStatus(response, json, text, 'BotBooru', { isVerify: true });
    }

    const externalUserId = json?.id ?? json?.user_id ?? null;
    const username = String(json?.username || json?.name || json?.handle || json?.email || '').trim();
    const hasIdentity = Boolean(username || externalUserId !== null);

    if (!json || !hasIdentity) {
        throw new ExternalAccountError('BotBooru session token is invalid or has expired.', {
            statusCode: 401,
            code: 'TOKEN_EXPIRED',
            expired: true,
        });
    }

    return { token, username: username || 'BotBooru User', externalUserId };
}

const PROVIDER_CONFIG = {
    [EXTERNAL_PROVIDERS.CHUB]: {
        id: EXTERNAL_PROVIDERS.CHUB,
        label: 'Chub.ai',
        tokenKey: SECRET_KEYS.CHUB_TOKEN,
        credentialsKey: SECRET_KEYS.CHUB_CREDENTIALS,
        login: loginChub,
        verify: verifyChub,
    },
    [EXTERNAL_PROVIDERS.BOTBOORU]: {
        id: EXTERNAL_PROVIDERS.BOTBOORU,
        label: 'BotBooru',
        tokenKey: SECRET_KEYS.BOTBOORU_TOKEN,
        credentialsKey: SECRET_KEYS.BOTBOORU_CREDENTIALS,
        login: loginBotBooru,
        verify: verifyBotBooru,
    },
};

/**
 * Resolves provider configuration or throws 400 if unsupported.
 * @param {string} provider Provider identifier
 * @returns {typeof PROVIDER_CONFIG[keyof typeof PROVIDER_CONFIG]} Provider config
 */
function getProviderConfig(provider) {
    const config = PROVIDER_CONFIG[provider];
    if (!config) {
        throw new ExternalAccountError(`Unsupported external account provider: ${provider}`, {
            statusCode: 400,
            code: 'UNSUPPORTED_PROVIDER',
        });
    }
    return config;
}

/**
 * Creates default non-sensitive account state for a provider.
 * @param {string} provider Provider identifier
 * @returns {object} Default metadata state
 */
function createDefaultAccountState(provider) {
    return {
        provider,
        linked: false,
        username: '',
        externalUserId: null,
        authMode: null,
        hasSavedCredentials: false,
        lastVerifiedAt: null,
        status: 'unlinked',
        lastError: null,
    };
}

/**
 * Deletes all stored secret entries for a given key in SecretManager.
 * @param {SecretManager} secretManager Secret manager instance
 * @param {string} key Secret key
 */
function clearSecretKey(secretManager, key) {
    const state = secretManager.getSecretState();
    const entries = state[key];
    if (!Array.isArray(entries)) {
        return;
    }
    for (const entry of entries) {
        secretManager.deleteSecret(key, entry.id);
    }
}

/**
 * Replaces a secret key with a single active value.
 * @param {SecretManager} secretManager Secret manager instance
 * @param {string} key Secret key
 * @param {string} value Secret value
 * @param {string} label Label for the secret
 */
function replaceSecretKey(secretManager, key, value, label) {
    clearSecretKey(secretManager, key);
    secretManager.writeSecret(key, value, label);
}

/**
 * Reads the raw external-accounts.json file for a user.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @returns {Record<string, any>} Raw account metadata map
 */
function readAccountsFile(directories) {
    const filePath = path.join(directories.root, EXTERNAL_ACCOUNTS_FILE);
    if (!fs.existsSync(filePath)) {
        return {};
    }

    try {
        const content = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(content);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (error) {
        console.warn('Failed to parse external-accounts.json, using defaults:', error);
        return {};
    }
}

/**
 * Writes the external-accounts.json file atomically for a user.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @param {Record<string, any>} data Metadata map to persist
 */
function writeAccountsFile(directories, data) {
    if (!fs.existsSync(directories.root)) {
        fs.mkdirSync(directories.root, { recursive: true });
    }
    const filePath = path.join(directories.root, EXTERNAL_ACCOUNTS_FILE);
    writeFileAtomicSync(filePath, JSON.stringify(data, null, 4), 'utf-8');
}

/**
 * Reconciles persisted metadata with actual secrets present in SecretManager.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @returns {Record<string, any>} Reconciled metadata map for all providers
 */
export function readExternalAccountsStatus(directories) {
    const rawData = readAccountsFile(directories);
    const secretManager = new SecretManager(directories);
    const statusMap = {};

    for (const config of Object.values(PROVIDER_CONFIG)) {
        const stored = rawData[config.id] && typeof rawData[config.id] === 'object' ? rawData[config.id] : {};
        const hasToken = Boolean(secretManager.readSecret(config.tokenKey));
        const hasSavedCredentials = Boolean(secretManager.readSecret(config.credentialsKey));
        const base = createDefaultAccountState(config.id);

        if (!hasToken) {
            statusMap[config.id] = {
                ...base,
                hasSavedCredentials,
                lastError: stored.lastError || null,
            };
            continue;
        }

        const status = stored.status === 'expired' ? 'expired' : 'connected';
        statusMap[config.id] = {
            ...base,
            linked: true,
            username: typeof stored.username === 'string' ? stored.username : '',
            externalUserId: stored.externalUserId ?? null,
            authMode: stored.authMode === 'credentials' || stored.authMode === 'token' ? stored.authMode : 'token',
            hasSavedCredentials,
            lastVerifiedAt: typeof stored.lastVerifiedAt === 'string' ? stored.lastVerifiedAt : null,
            status,
            lastError: typeof stored.lastError === 'string' ? stored.lastError : null,
        };
    }

    return statusMap;
}

/**
 * Updates metadata for a single provider in external-accounts.json.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @param {string} provider Provider identifier
 * @param {object} patch Fields to update
 * @returns {object} Updated reconciled provider status
 */
function updateProviderMetadata(directories, provider, patch) {
    const current = readAccountsFile(directories);
    const existing = current[provider] && typeof current[provider] === 'object'
        ? current[provider]
        : createDefaultAccountState(provider);

    current[provider] = {
        ...createDefaultAccountState(provider),
        ...existing,
        ...patch,
        provider,
    };

    writeAccountsFile(directories, current);
    return readExternalAccountsStatus(directories)[provider];
}

/**
 * Reads saved credentials JSON for a provider from SecretManager.
 * @param {SecretManager} secretManager Secret manager instance
 * @param {string} credentialsKey Secret key for credentials
 * @returns {{ identifier: string, password: string } | null} Parsed credentials or null
 */
function readSavedCredentials(secretManager, credentialsKey) {
    const raw = secretManager.readSecret(credentialsKey);
    if (!raw) {
        return null;
    }

    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.identifier === 'string' && typeof parsed.password === 'string') {
            return { identifier: parsed.identifier, password: parsed.password };
        }
    } catch {
        // Ignore malformed credentials JSON
    }

    return null;
}

/**
 * Refreshes a provider session using provided or saved credentials.
 * @param {import('../users.js').UserDirectoryList} directories User directories
 * @param {string} provider Provider identifier
 * @param {object} [credentialsOverride] Optional credentials provided by the user
 * @param {string} [credentialsOverride.identifier] Username or email
 * @param {string} [credentialsOverride.password] Password
 * @param {boolean} [credentialsOverride.saveCredentials] Whether to save provided credentials
 * @returns {Promise<object>} Updated provider account status
 */
export async function refreshProviderSession(directories, provider, credentialsOverride = {}) {
    const config = getProviderConfig(provider);
    const secretManager = new SecretManager(directories);

    const saved = readSavedCredentials(secretManager, config.credentialsKey);
    const identifier = String(credentialsOverride?.identifier || saved?.identifier || '').trim();
    const password = String(credentialsOverride?.password || saved?.password || '');

    if (!identifier || !password) {
        throw new ExternalAccountError('No saved credentials found. Please enter your login credentials to renew the token.', {
            statusCode: 400,
            code: 'MISSING_CREDENTIALS',
        });
    }

    try {
        const { token, username, externalUserId = null } = await config.login(identifier, password);
        replaceSecretKey(secretManager, config.tokenKey, token, username || identifier);

        const shouldSaveCredentials = Boolean(credentialsOverride?.saveCredentials);
        if (credentialsOverride?.password && shouldSaveCredentials) {
            replaceSecretKey(
                secretManager,
                config.credentialsKey,
                JSON.stringify({ identifier, password }),
                username || identifier,
            );
        }

        return updateProviderMetadata(directories, config.id, {
            linked: true,
            username,
            externalUserId,
            authMode: 'credentials',
            hasSavedCredentials: Boolean(secretManager.readSecret(config.credentialsKey)),
            lastVerifiedAt: new Date().toISOString(),
            status: 'connected',
            lastError: null,
        });
    } catch (error) {
        const message = error?.message || `Failed to renew ${config.label} session.`;
        if (secretManager.readSecret(config.tokenKey)) {
            updateProviderMetadata(directories, config.id, {
                lastError: message,
                ...(error?.expired ? { status: 'expired' } : {}),
            });
        }
        throw error;
    }
}

/**
 * Returns Chub.ai authentication headers for the user's saved token, if linked.
 * @param {import('../users.js').UserDirectoryList} [directories] User directories
 * @returns {Record<string, string>} Auth headers or empty object
 */
export function getChubAuthHeaders(directories) {
    if (!directories?.root) {
        return {};
    }

    try {
        const secretManager = new SecretManager(directories);
        const token = secretManager.readSecret(SECRET_KEYS.CHUB_TOKEN);
        if (!token) {
            return {};
        }

        return {
            'samwise': token,
            'CH-API-KEY': token,
        };
    } catch (error) {
        console.warn('Failed to read Chub auth headers:', error);
        return {};
    }
}

/**
 * Returns BotBooru authentication headers for the user's saved token, if linked.
 * @param {import('../users.js').UserDirectoryList} [directories] User directories
 * @returns {Record<string, string>} Auth headers or empty object
 */
export function getBotBooruAuthHeaders(directories) {
    if (!directories?.root) {
        return {};
    }

    try {
        const secretManager = new SecretManager(directories);
        const token = secretManager.readSecret(SECRET_KEYS.BOTBOORU_TOKEN);
        if (!token) {
            return {};
        }

        return {
            'Authorization': `Bearer ${token}`,
        };
    } catch (error) {
        console.warn('Failed to read BotBooru auth headers:', error);
        return {};
    }
}

/**
 * Normalizes a Chub.ai search node into a lightweight favorite card descriptor.
 * @param {any} node Raw node object from Chub.ai search API
 * @returns {object | null} Normalized favorite card item or null if invalid
 */
export function normalizeChubFavoriteNode(node) {
    if (!node || typeof node !== 'object') {
        return null;
    }

    const fullPath = String(node.fullPath || '').trim();
    if (!fullPath) {
        return null;
    }

    const projectSpace = String(node.projectSpace || 'characters').toLowerCase();
    if (projectSpace !== 'characters') {
        return null;
    }

    const creator = fullPath.includes('/') ? fullPath.split('/')[0] : '';
    const imageUrl = String(node.avatar_url || node.max_res_url || '').trim();
    const relatedLorebooks = Array.isArray(node.related_lorebooks) ? node.related_lorebooks : [];

    return {
        id: String(node.id ?? fullPath),
        provider: EXTERNAL_PROVIDERS.CHUB,
        name: String(node.name || fullPath).trim(),
        creator,
        importTarget: fullPath,
        imageUrl,
        siteUrl: `https://chub.ai/characters/${fullPath}`,
        hasLorebook: relatedLorebooks.length > 0,
        tags: Array.isArray(node.topics) ? node.topics.filter(Boolean).slice(0, 8) : [],
    };
}

/**
 * Normalizes a BotBooru favorite post into a lightweight favorite card descriptor.
 * Excludes standalone lorebook favorites so only character cards are listed.
 * @param {any} post Raw post object from BotBooru favorites API
 * @returns {object | null} Normalized favorite card item or null if not a character card
 */
export function normalizeBotBooruFavoritePost(post) {
    if (!post || typeof post !== 'object') {
        return null;
    }

    if (String(post.kind || '').toLowerCase() === 'lorebook') {
        return null;
    }

    const id = post.id != null ? String(post.id).trim() : '';
    if (!id) {
        return null;
    }

    const rawName = String(post.meta_name || post.character_name || '').trim();
    const creator = String(post.uploader_name || post.uploader_username || post.author || '').trim();
    const filename = String(post.filename || '').trim();
    const imageUrl = filename ? `https://botbooru.com/images/preview/640/${encodeURIComponent(filename)}` : '';
    const linkedLorebooks = Array.isArray(post.linked_lorebooks) ? post.linked_lorebooks : [];
    const tags = Array.isArray(post.tags)
        ? post.tags.map(tag => (typeof tag === 'string' ? tag : tag?.name)).filter(Boolean).slice(0, 8)
        : [];

    return {
        id,
        provider: EXTERNAL_PROVIDERS.BOTBOORU,
        name: rawName || `Character #${id}`,
        creator,
        importTarget: `https://botbooru.com/character/${id}`,
        imageUrl,
        siteUrl: `https://botbooru.com/character/${id}`,
        hasLorebook: Boolean(post.has_lorebook || linkedLorebooks.length > 0),
        tags,
    };
}

/**
 * Checks whether an image URL is permitted for a provider's thumbnail proxy.
 * @param {string} provider Provider identifier
 * @param {string} rawUrl Candidate thumbnail URL
 * @returns {URL | null} Parsed URL if allowed, otherwise null
 */
export function validateThumbnailUrlForProvider(provider, rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') {
        return null;
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        return null;
    }

    if (parsed.protocol !== 'https:') {
        return null;
    }

    const host = parsed.hostname.toLowerCase();
    const allowedHosts = provider === EXTERNAL_PROVIDERS.CHUB
        ? ['chub.ai', 'avatars.charhub.io', 'charhub.io']
        : provider === EXTERNAL_PROVIDERS.BOTBOORU
            ? ['botbooru.com']
            : [];

    const isAllowed = allowedHosts.some(domain => host === domain || host.endsWith(`.${domain}`));
    return isAllowed ? parsed : null;
}

/**
 * Fetches favorite character cards from Chub.ai for the linked account.
 * @param {string} token Chub session token
 * @param {{ page?: number, limit?: number }} [options] Pagination options
 * @returns {Promise<{ items: object[], page: number, limit: number, total: number | null, hasMore: boolean }>} Favorites page
 */
async function fetchChubFavorites(token, { page = 1, limit = 24 } = {}) {
    const params = new URLSearchParams({
        first: String(limit),
        page: String(page),
        namespace: 'characters',
        my_favorites: 'true',
        nsfw: 'true',
        nsfl: 'true',
        chub: 'true',
        count: 'true',
        include_forks: 'true',
    });

    const response = await fetchWithTimeout(`https://gateway.chub.ai/search?${params.toString()}`, {
        method: 'POST',
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': USER_AGENT,
            'samwise': token,
            'CH-API-KEY': token,
        },
        body: '{}',
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        throwForUpstreamStatus(response, json, text, 'Chub.ai', { isVerify: true });
    }

    const nodes = Array.isArray(json?.data?.nodes)
        ? json.data.nodes
        : (Array.isArray(json?.nodes) ? json.nodes : []);
    const total = Number.isFinite(Number(json?.data?.count)) ? Number(json.data.count) : null;
    const items = nodes.map(normalizeChubFavoriteNode).filter(Boolean);
    const hasMore = total !== null ? page * limit < total : nodes.length >= limit;

    return { items, page, limit, total, hasMore };
}

/**
 * Fetches favorite character cards from BotBooru for the linked account.
 * @param {string} token BotBooru Bearer token
 * @param {string | number | null} externalUserId Cached external user id
 * @param {{ page?: number, limit?: number }} [options] Pagination options
 * @returns {Promise<{ items: object[], page: number, limit: number, total: number | null, hasMore: boolean, externalUserId: string | number | null }>} Favorites page
 */
async function fetchBotBooruFavorites(token, externalUserId, { page = 1, limit = 24 } = {}) {
    let resolvedUserId = externalUserId;
    if (resolvedUserId === null || resolvedUserId === undefined || resolvedUserId === '') {
        const verified = await verifyBotBooru(token);
        resolvedUserId = verified.externalUserId;
    }

    if (resolvedUserId === null || resolvedUserId === undefined || resolvedUserId === '') {
        throw new ExternalAccountError('Could not determine BotBooru user ID for this account. Please verify your account again.', {
            statusCode: 400,
            code: 'MISSING_USER_ID',
        });
    }

    const params = new URLSearchParams({
        page: String(page),
        per_page: String(limit),
        hide_ai: 'false',
    });

    const response = await fetchWithTimeout(`https://botbooru.com/api/users/${encodeURIComponent(String(resolvedUserId))}/favorites?${params.toString()}`, {
        method: 'GET',
        headers: {
            'Accept': 'application/json',
            'User-Agent': USER_AGENT,
            'Authorization': `Bearer ${token}`,
        },
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        if (response.status === 403) {
            const detail = extractUpstreamError(json, text, '');
            if (/hide|private|hidden/i.test(detail)) {
                throw new ExternalAccountError(detail, {
                    statusCode: 403,
                    code: 'FAVORITES_HIDDEN',
                });
            }
        }
        throwForUpstreamStatus(response, json, text, 'BotBooru', { isVerify: true });
    }

    const rawItems = Array.isArray(json)
        ? json
        : (Array.isArray(json?.items) ? json.items : []);
    const total = Array.isArray(json)
        ? rawItems.length
        : (Number.isFinite(Number(json?.total)) ? Number(json.total) : null);
    const items = rawItems.map(normalizeBotBooruFavoritePost).filter(Boolean);
    const hasMore = total !== null ? page * limit < total : rawItems.length >= limit;

    return { items, page, limit, total, hasMore, externalUserId: resolvedUserId };
}

/**
 * Normalizes a character collection from Chub chat metadata (object map or array) into [key, char] pairs.
 * @param {any} collection Raw characters or removed_characters collection
 * @returns {Array<[string, any]>} Key/character pairs
 */
function toChubCharacterEntries(collection) {
    if (Array.isArray(collection)) {
        return collection
            .filter(entry => entry && typeof entry === 'object')
            .map((entry, index) => [entry.id != null ? String(entry.id).trim() : String(index), entry]);
    }
    if (collection && typeof collection === 'object') {
        return Object.entries(collection)
            .filter(([, entry]) => entry && typeof entry === 'object')
            .map(([key, entry]) => [String(key).trim(), entry]);
    }
    return [];
}

/**
 * Normalizes a single Chub chat character descriptor.
 * @param {any} rawChar Raw Chub character object
 * @param {string} [fallbackId=''] Fallback character ID from map key
 * @param {{ characterDeleted?: boolean, isPrimary?: boolean }} [flags] Status flags
 * @returns {{ characterId: string, characterFullPath: string, characterName: string, imageUrl: string, characterDeleted: boolean, isPrimary: boolean }}
 */
function normalizeChubChatCharacterEntry(rawChar, fallbackId = '', { characterDeleted = false, isPrimary = false } = {}) {
    const characterId = rawChar?.id != null
        ? String(rawChar.id).trim()
        : String(fallbackId || '').trim();
    const characterFullPath = String(rawChar?.full_path || rawChar?.fullPath || '').trim();
    const characterName = String(rawChar?.name || '').trim() || 'Character';
    const imageUrl = String(rawChar?.avatar_url || rawChar?.avatar || rawChar?.max_res_url || '').trim();

    return {
        characterId,
        characterFullPath,
        characterName,
        imageUrl,
        characterDeleted: Boolean(characterDeleted || rawChar?.is_deleted || rawChar?.deleted),
        isPrimary: Boolean(isPrimary),
    };
}

/**
 * Collects explicit persona/user IDs declared anywhere on a Chub chat object (top-level, config, meta, personas).
 * Never includes `primaryCharId`.
 * @param {any} chat Raw Chub chat object
 * @returns {Set<string>} Set of non-bot persona IDs
 */
function collectChubNonBotIds(chat) {
    const primaryCharId = chat?.character_id != null ? String(chat.character_id).trim() : '';
    /** @type {Set<string>} */
    const ids = new Set();

    const addId = (val) => {
        if (val == null) {
            return;
        }
        const idStr = String(val).trim();
        if (idStr && idStr !== primaryCharId) {
            ids.add(idStr);
        }
    };

    for (const container of [chat, chat?.config, chat?.meta]) {
        if (!container || typeof container !== 'object') {
            continue;
        }
        addId(container.persona_id);
        addId(container.user_persona_id);
        addId(container.persona?.id);
        if (typeof container.persona === 'number' || typeof container.persona === 'string') {
            addId(container.persona);
        }
    }

    if (Array.isArray(chat?.personas)) {
        for (const p of chat.personas) {
            if (p && typeof p === 'object') {
                addId(p.id ?? p.persona_id);
            } else {
                addId(p);
            }
        }
    } else if (chat?.personas && typeof chat.personas === 'object') {
        for (const [key, p] of Object.entries(chat.personas)) {
            addId(p && typeof p === 'object' ? (p.id ?? key) : key);
        }
    }

    return ids;
}

/**
 * Checks whether a Chub character map entry represents a non-bot participant (user, persona, or system)
 * rather than an actual character card.
 * @param {any} rawChar Raw Chub character object
 * @param {string} key Map key / ID
 * @param {any} chat Parent Chub chat object
 * @param {Set<string>} userSpeakerIds Speaker IDs seen on non-bot (user) messages
 * @param {Set<string>} botSpeakerIds Speaker IDs seen on bot messages
 * @param {Set<string>} nonBotIds Persona/user IDs declared on chat metadata/config
 * @returns {boolean} True if this entry is a user/persona placeholder and should be excluded from character cards
 */
function isChubNonBotParticipant(rawChar, key, chat, userSpeakerIds, botSpeakerIds, nonBotIds = collectChubNonBotIds(chat)) {
    const primaryCharId = chat?.character_id != null ? String(chat.character_id).trim() : '';
    const idStr = rawChar?.id != null ? String(rawChar.id).trim() : String(key || '').trim();
    const keyLower = String(key || '').trim().toLowerCase();

    if (keyLower === '-1' || keyLower === '0' || keyLower === 'user' || keyLower === 'persona') {
        return true;
    }

    if (idStr) {
        const numericId = Number(idStr);
        if (Number.isFinite(numericId) && numericId <= 0) {
            return true;
        }
    }

    if (
        rawChar?.is_user === true
        || rawChar?.isUser === true
        || rawChar?.is_persona === true
        || rawChar?.isPersona === true
        || rawChar?.persona === true
        || rawChar?.is_you === true
        || rawChar?.isYou === true
        || rawChar?.is_bot === false
        || rawChar?.isBot === false
    ) {
        return true;
    }

    const kind = String(
        rawChar?.type
        || rawChar?.role
        || rawChar?.projectSpace
        || rawChar?.project_space
        || '',
    ).trim().toLowerCase();
    if (kind === 'user' || kind === 'persona' || kind === 'personas' || kind === 'system') {
        return true;
    }

    const fullPath = String(rawChar?.full_path || rawChar?.fullPath || '').trim().toLowerCase();
    if (fullPath.startsWith('personas/')) {
        return true;
    }

    const avatarUrl = String(rawChar?.avatar_url || rawChar?.avatar || rawChar?.max_res_url || '').trim().toLowerCase();
    if (avatarUrl.includes('/personas/')) {
        return true;
    }

    const chatUserId = chat?.user_id != null ? String(chat.user_id).trim() : '';
    if (idStr && nonBotIds.has(idStr)) {
        return true;
    }
    if (idStr && idStr !== primaryCharId && chatUserId && idStr === chatUserId && !fullPath) {
        return true;
    }

    if (idStr && idStr !== primaryCharId && userSpeakerIds.has(idStr) && !botSpeakerIds.has(idStr)) {
        return true;
    }

    return false;
}

/**
 * Extracts all unique character descriptors participating in a Chub chat (active, removed, and message speakers).
 * Excludes user/persona placeholders (e.g. speaker_id -1 / 0) and places the primary character first.
 * @param {any} chat Raw Chub chat object
 * @param {any[]} [messages=[]] Optional list of chat messages to discover additional speaker IDs
 * @returns {Array<{ characterId: string, characterFullPath: string, characterName: string, imageUrl: string, characterDeleted: boolean, isPrimary: boolean }>}
 */
export function extractChubChatCharacters(chat, messages = []) {
    if (!chat || typeof chat !== 'object') {
        return [];
    }

    const primaryCharId = chat.character_id != null ? String(chat.character_id).trim() : '';
    const nonBotIds = collectChubNonBotIds(chat);

    /** @type {Set<string>} */
    const userSpeakerIds = new Set();
    /** @type {Set<string>} */
    const botSpeakerIds = new Set();
    for (const msg of messages) {
        if (!msg || typeof msg !== 'object') {
            continue;
        }
        const speakerId = msg.speaker_id != null ? String(msg.speaker_id).trim() : '';
        if (!speakerId) {
            continue;
        }
        if (msg.is_bot) {
            botSpeakerIds.add(speakerId);
        } else {
            userSpeakerIds.add(speakerId);
        }
    }

    /** @type {Map<string, ReturnType<typeof normalizeChubChatCharacterEntry>>} */
    const byKey = new Map();

    const addEntry = (entry) => {
        const key = entry.characterId
            ? `id:${entry.characterId}`
            : (entry.characterFullPath ? `path:${entry.characterFullPath.toLowerCase()}` : `name:${entry.characterName.toLowerCase()}`);

        const existing = byKey.get(key);
        if (!existing) {
            byKey.set(key, entry);
            return;
        }

        // Prefer active over deleted and fill any missing metadata
        byKey.set(key, {
            characterId: existing.characterId || entry.characterId,
            characterFullPath: existing.characterFullPath || entry.characterFullPath,
            characterName: existing.characterName !== 'Character' ? existing.characterName : entry.characterName,
            imageUrl: existing.imageUrl || entry.imageUrl,
            characterDeleted: existing.characterDeleted && entry.characterDeleted,
            isPrimary: existing.isPrimary || entry.isPrimary,
        });
    };

    for (const [key, rawChar] of toChubCharacterEntries(chat.characters)) {
        if (isChubNonBotParticipant(rawChar, key, chat, userSpeakerIds, botSpeakerIds, nonBotIds)) {
            continue;
        }
        const entry = normalizeChubChatCharacterEntry(rawChar, key, { characterDeleted: false });
        addEntry(entry);
    }

    for (const [key, rawChar] of toChubCharacterEntries(chat.removed_characters)) {
        if (isChubNonBotParticipant(rawChar, key, chat, userSpeakerIds, botSpeakerIds, nonBotIds)) {
            continue;
        }
        const entry = normalizeChubChatCharacterEntry(rawChar, key, { characterDeleted: true });
        addEntry(entry);
    }

    if (Array.isArray(chat.character_ids)) {
        for (const rawId of chat.character_ids) {
            const idStr = rawId != null ? String(rawId).trim() : '';
            const numId = Number(idStr);
            if (
                !idStr
                || (Number.isFinite(numId) && numId <= 0)
                || nonBotIds.has(idStr)
                || (idStr !== primaryCharId && userSpeakerIds.has(idStr) && !botSpeakerIds.has(idStr))
                || byKey.has(`id:${idStr}`)
            ) {
                continue;
            }
            addEntry({
                characterId: idStr,
                characterFullPath: '',
                characterName: 'Character',
                imageUrl: '',
                characterDeleted: false,
                isPrimary: idStr === primaryCharId,
            });
        }
    }

    for (const msg of messages) {
        if (!msg || typeof msg !== 'object' || !msg.is_bot) {
            continue;
        }
        const speakerId = msg.speaker_id != null ? String(msg.speaker_id).trim() : '';
        const numSpeaker = Number(speakerId);
        if (!speakerId || (Number.isFinite(numSpeaker) && numSpeaker <= 0) || byKey.has(`id:${speakerId}`)) {
            continue;
        }
        addEntry({
            characterId: speakerId,
            characterFullPath: '',
            characterName: String(msg.speaker_name || msg.name || '').trim() || 'Character',
            imageUrl: '',
            characterDeleted: false,
            isPrimary: speakerId === primaryCharId,
        });
    }

    if (primaryCharId && !(Number.isFinite(Number(primaryCharId)) && Number(primaryCharId) <= 0) && !byKey.has(`id:${primaryCharId}`)) {
        addEntry({
            characterId: primaryCharId,
            characterFullPath: '',
            characterName: String(chat.character_name || '').trim() || 'Character',
            imageUrl: '',
            characterDeleted: false,
            isPrimary: true,
        });
    }

    if (byKey.size === 0 && chat.character_name) {
        addEntry({
            characterId: '',
            characterFullPath: '',
            characterName: String(chat.character_name).trim() || 'Character',
            imageUrl: '',
            characterDeleted: false,
            isPrimary: true,
        });
    }

    const entries = Array.from(byKey.values());
    if (entries.length === 0) {
        return [];
    }

    let primaryIndex = primaryCharId ? entries.findIndex(e => e.characterId === primaryCharId) : -1;
    if (primaryIndex < 0) {
        primaryIndex = entries.findIndex(e => !e.characterDeleted);
    }
    if (primaryIndex < 0) {
        primaryIndex = 0;
    }

    const ordered = [
        { ...entries[primaryIndex], isPrimary: true },
        ...entries.filter((_, idx) => idx !== primaryIndex).map(e => ({ ...e, isPrimary: false })),
    ];

    return ordered;
}

/**
 * Normalizes a Chub.ai chat list entry into a lightweight descriptor for the UI.
 * @param {any} chat Raw chat object from Chub /api/core/chats
 * @returns {object | null} Normalized chat descriptor or null if invalid
 */
export function normalizeChubChatItem(chat) {
    if (!chat || typeof chat !== 'object' || chat.id == null) {
        return null;
    }

    const id = String(chat.id).trim();
    if (!id) {
        return null;
    }

    const chatCharacters = extractChubChatCharacters(chat);
    const primaryChar = chatCharacters[0] || {
        characterId: chat.character_id != null ? String(chat.character_id).trim() : '',
        characterFullPath: '',
        characterName: String(chat.character_name || '').trim() || 'Character',
        imageUrl: '',
        characterDeleted: false,
        isPrimary: true,
    };

    const isGroup = Boolean(chat.is_group || chatCharacters.length > 1);
    const fallbackTitle = isGroup
        ? chatCharacters.map(c => c.characterName).filter(Boolean).join(', ') || primaryChar.characterName
        : primaryChar.characterName;
    const title = String(chat.name || '').trim() || fallbackTitle;
    const messageCount = Number.isFinite(Number(chat.chat_count)) ? Number(chat.chat_count) : null;

    return {
        id,
        provider: EXTERNAL_PROVIDERS.CHUB,
        title,
        characterId: primaryChar.characterId,
        characterFullPath: primaryChar.characterFullPath,
        characterName: primaryChar.characterName,
        imageUrl: primaryChar.imageUrl,
        messageCount,
        updatedAt: chat.updated_at || chat.created_at || null,
        summary: String(chat.summary || '').trim(),
        characterDeleted: primaryChar.characterDeleted,
        isGroup,
        characters: chatCharacters,
    };
}

/**
 * Converts a Chub v2 chat payload ({ chat, chatMessages }) into SillyTavern JSONL text and metadata.
 * @param {any} chatPayload Chub chat v2 payload
 * @param {{ userName?: string }} [options] Conversion options
 * @returns {{ jsonl: string, header: object, messages: object[], chatId: string, title: string, isGroup: boolean, characters: ReturnType<typeof extractChubChatCharacters>, characterId: string, characterFullPath: string, characterName: string, characterDeleted: boolean, messageCount: number }}
 */
export function buildSillyTavernJsonlFromChubChat(chatPayload, { userName = 'You' } = {}) {
    const chat = chatPayload?.chat;
    const chatMessages = chatPayload?.chatMessages;

    if (!chat || typeof chat !== 'object' || !chatMessages || typeof chatMessages !== 'object') {
        throw new ExternalAccountError('Chub.ai returned an invalid chat payload.', {
            statusCode: 502,
            code: 'UPSTREAM_ERROR',
        });
    }

    const allMessages = Object.values(chatMessages)
        .filter(msg => msg && typeof msg === 'object' && msg.id != null)
        .sort((a, b) => Number(a.id) - Number(b.id));

    // Group sibling bot swipes by parent_id so alternative regenerations are preserved
    /** @type {Map<string, any[]>} */
    const botSiblingsByParent = new Map();
    for (const msg of allMessages) {
        if (!msg.is_bot) {
            continue;
        }
        const parentKey = msg.parent_id != null ? String(msg.parent_id) : '__root__';
        if (!botSiblingsByParent.has(parentKey)) {
            botSiblingsByParent.set(parentKey, []);
        }
        botSiblingsByParent.get(parentKey).push(msg);
    }

    const mainMessages = allMessages.filter(msg => Boolean(msg.is_main));
    const chatCharacters = extractChubChatCharacters(chat, mainMessages);
    const primaryChar = chatCharacters[0] || {
        characterId: chat.character_id != null ? String(chat.character_id).trim() : '',
        characterFullPath: '',
        characterName: String(chat.character_name || '').trim() || 'Character',
        imageUrl: '',
        characterDeleted: false,
        isPrimary: true,
    };

    const isGroup = Boolean(chat.is_group || chatCharacters.length > 1);
    const fallbackTitle = isGroup
        ? chatCharacters.map(c => c.characterName).filter(Boolean).join(', ') || primaryChar.characterName
        : primaryChar.characterName;
    const title = String(chat.name || '').trim() || fallbackTitle;

    /** @type {Map<string, typeof primaryChar>} */
    const charById = new Map();
    for (const charEntry of chatCharacters) {
        if (charEntry.characterId) {
            charById.set(charEntry.characterId, charEntry);
        }
    }

    const header = {
        user_name: userName,
        character_name: isGroup ? title : primaryChar.characterName,
        create_date: chat.created_at || new Date().toISOString(),
        chat_metadata: {
            chub_chat_id: String(chat.id ?? ''),
            ...(primaryChar.characterId ? { chub_character_id: primaryChar.characterId } : {}),
            ...(primaryChar.characterFullPath ? { chub_full_path: primaryChar.characterFullPath } : {}),
            ...(isGroup ? {
                chub_is_group: true,
                chub_characters: chatCharacters.map(c => ({
                    characterId: c.characterId,
                    characterFullPath: c.characterFullPath,
                    characterName: c.characterName,
                    characterDeleted: c.characterDeleted,
                })),
            } : {}),
        },
    };

    const lines = [JSON.stringify(header)];
    const structuredMessages = [];

    for (const msg of mainMessages) {
        const isBot = Boolean(msg.is_bot);
        const rawSpeakerId = msg.speaker_id != null ? String(msg.speaker_id).trim() : '';
        const validSpeakerId = rawSpeakerId && rawSpeakerId !== '-1' && rawSpeakerId !== '0' ? rawSpeakerId : '';
        const speakerMeta = isBot
            ? (charById.get(validSpeakerId) || primaryChar)
            : null;
        const speakerName = isBot
            ? (String(speakerMeta?.characterName || msg.speaker_name || msg.name || primaryChar.characterName).trim() || primaryChar.characterName)
            : userName;
        const speakerCharacterId = isBot ? (speakerMeta?.characterId || validSpeakerId || primaryChar.characterId || '') : '';
        const speakerFullPath = isBot ? (speakerMeta?.characterFullPath || '') : '';

        const content = String(msg.message ?? '');
        let swipes = [content];
        let swipeId = 0;

        if (isBot) {
            const parentKey = msg.parent_id != null ? String(msg.parent_id) : '__root__';
            const siblings = botSiblingsByParent.get(parentKey) || [msg];
            if (siblings.length > 1) {
                swipes = siblings.map(sibling => String(sibling.message ?? ''));
                const foundIdx = siblings.findIndex(sibling => String(sibling.id) === String(msg.id));
                swipeId = foundIdx >= 0 ? foundIdx : 0;
            }
        }

        const baseMessage = {
            name: speakerName,
            is_user: !isBot,
            is_system: false,
            send_date: msg.created_at || new Date().toISOString(),
            mes: content,
            swipes,
            swipe_id: swipeId,
        };

        lines.push(JSON.stringify(baseMessage));
        structuredMessages.push({
            ...baseMessage,
            ...(isBot && speakerCharacterId ? { speakerCharacterId } : {}),
            ...(isBot && speakerFullPath ? { speakerFullPath } : {}),
        });
    }

    return {
        jsonl: lines.join('\n'),
        header,
        messages: structuredMessages,
        chatId: String(chat.id ?? ''),
        title,
        isGroup,
        characters: chatCharacters,
        characterId: primaryChar.characterId,
        characterFullPath: primaryChar.characterFullPath,
        characterName: primaryChar.characterName,
        characterDeleted: primaryChar.characterDeleted,
        messageCount: mainMessages.length,
    };
}

/**
 * Fetches Chub character metadata by numeric ID using an in-memory request cache.
 * @param {string} characterId Chub character ID
 * @param {Record<string, string>} headers Chub auth headers
 * @param {Map<string, Promise<any>>} cache Shared per-request lookup cache
 * @param {number} [timeoutMs=8000] Request timeout
 * @param {typeof fetchWithTimeout} [fetchFn=fetchWithTimeout] Fetch function
 * @returns {Promise<{ status: number, node: any | null }>}
 */
async function lookupChubCharacterCached(characterId, headers, cache, timeoutMs = 8000, fetchFn = fetchWithTimeout) {
    const key = String(characterId || '').trim();
    if (!key) {
        return { status: 400, node: null };
    }
    if (!cache.has(key)) {
        cache.set(key, (async () => {
            try {
                const charResp = await fetchFn(
                    `https://gateway.chub.ai/api/characters/${encodeURIComponent(key)}`,
                    { method: 'GET', headers },
                    timeoutMs,
                );
                if (!charResp.ok) {
                    return { status: charResp.status, node: null };
                }
                const { json: charJson } = await parseJsonSafe(charResp);
                return { status: charResp.status, node: charJson?.node || null };
            } catch (error) {
                console.warn(`Failed to look up Chub character ${key}:`, error);
                return { status: 0, node: null };
            }
        })());
    }
    return cache.get(key);
}

/**
 * Enriches a Chub chat object by resolving missing character metadata and pruning non-bot persona IDs.
 * @param {any} rawChat Raw Chub chat object
 * @param {Record<string, string>} headers Chub auth headers
 * @param {object} [options] Enrichment options
 * @param {any[]} [options.messages=[]] Optional chat messages (used to distinguish bot speakers vs personas)
 * @param {Map<string, Promise<any>>} [options.characterCache] Optional shared character lookup cache
 * @param {boolean} [options.allowV2Fallback=false] Whether to inspect /v2/{chatId} if secondary IDs 404 on /characters/
 * @param {typeof fetchWithTimeout} [options.fetchFn=fetchWithTimeout] Optional fetch implementation
 * @returns {Promise<any>} Enriched chat object
 */
export async function enrichChubChatObject(rawChat, headers, { messages = [], characterCache = new Map(), allowV2Fallback = false, fetchFn = fetchWithTimeout } = {}) {
    if (!rawChat || typeof rawChat !== 'object') {
        return rawChat;
    }

    let workingChat = rawChat;
    let workingMessages = messages;
    const primaryCharId = workingChat.character_id != null ? String(workingChat.character_id).trim() : '';

    const initialChars = extractChubChatCharacters(workingChat, workingMessages);
    const charsNeedingLookup = initialChars.filter(
        char => char.characterId && (!char.characterFullPath || char.characterName === 'Character' || !char.imageUrl),
    );

    if (charsNeedingLookup.length === 0) {
        return workingChat;
    }

    const activeMap = Object.fromEntries(toChubCharacterEntries(workingChat.characters));
    const removedMap = Object.fromEntries(toChubCharacterEntries(workingChat.removed_characters));
    const excludedIds = new Set();
    let hasUnresolvedSecondary = false;

    await Promise.all(charsNeedingLookup.map(async (char) => {
        const { status, node } = await lookupChubCharacterCached(char.characterId, headers, characterCache, 8000, fetchFn);
        const resolvedPath = String(node?.fullPath || '').trim();
        const resolvedName = String(node?.name || '').trim();
        if (!node || (!resolvedPath && !resolvedName)) {
            if (char.characterId !== primaryCharId && (status !== 0 && status !== 429)) {
                hasUnresolvedSecondary = true;
            }
            return;
        }

        const nodeSpace = String(node.projectSpace || '').trim().toLowerCase();
        if (nodeSpace === 'personas' || resolvedPath.toLowerCase().startsWith('personas/') || node.is_persona === true) {
            excludedIds.add(char.characterId);
            delete activeMap[char.characterId];
            delete removedMap[char.characterId];
            return;
        }

        const targetMap = char.characterDeleted && !activeMap[char.characterId] ? removedMap : activeMap;
        const existing = targetMap[char.characterId] || {};
        targetMap[char.characterId] = {
            ...existing,
            id: existing.id ?? node.id ?? char.characterId,
            name: (existing.name && existing.name !== 'Character' ? existing.name : '') || resolvedName || char.characterName,
            full_path: existing.full_path || existing.fullPath || resolvedPath,
            avatar_url: existing.avatar_url || existing.avatar || node.avatar_url || node.max_res_url || '',
        };
    }));

    // In chat list mode (no messages loaded yet), if a secondary ID had no character node on /api/characters/{id},
    // inspect /v2/{chatId} so Chub user personas aren't miscounted as group characters.
    let inspectedV2 = workingMessages.length > 0;
    if (allowV2Fallback && hasUnresolvedSecondary && !inspectedV2 && workingChat.id != null) {
        try {
            const v2Url = `https://gateway.chub.ai/api/core/chats/v2/${encodeURIComponent(String(workingChat.id))}?include_messages=true&include_config=true&include_meta=true`;
            const v2Resp = await fetchFn(v2Url, { method: 'GET', headers }, 8000);
            if (v2Resp.ok) {
                const { json: v2Json } = await parseJsonSafe(v2Resp);
                if (v2Json?.chat && typeof v2Json.chat === 'object') {
                    workingChat = {
                        ...workingChat,
                        ...v2Json.chat,
                        characters: {
                            ...Object.fromEntries(toChubCharacterEntries(v2Json.chat.characters)),
                            ...activeMap,
                        },
                        removed_characters: {
                            ...Object.fromEntries(toChubCharacterEntries(v2Json.chat.removed_characters)),
                            ...removedMap,
                        },
                    };
                    if (v2Json.chatMessages && typeof v2Json.chatMessages === 'object') {
                        workingMessages = Object.values(v2Json.chatMessages).filter(m => m && typeof m === 'object' && m.is_main);
                    }
                    inspectedV2 = true;
                }
            }
        } catch (error) {
            console.warn(`Failed to inspect Chub v2 metadata for chat ${workingChat.id}:`, error);
        }
    }

    const botSpeakerIds = new Set(
        workingMessages
            .filter(m => m && typeof m === 'object' && m.is_bot && m.speaker_id != null)
            .map(m => String(m.speaker_id).trim()),
    );
    const v2ActiveMap = Object.fromEntries(toChubCharacterEntries(workingChat.characters));
    const v2RemovedMap = Object.fromEntries(toChubCharacterEntries(workingChat.removed_characters));

    for (const id of excludedIds) {
        delete v2ActiveMap[id];
        delete v2RemovedMap[id];
    }

    for (const char of charsNeedingLookup) {
        if (excludedIds.has(char.characterId)) {
            continue;
        }
        const cached = await lookupChubCharacterCached(char.characterId, headers, characterCache, 8000, fetchFn);
        const resolvedPath = String(cached.node?.fullPath || '').trim();
        const resolvedName = String(cached.node?.name || '').trim();
        if (!cached.node || (!resolvedPath && !resolvedName)) {
            const isClientOrMissing = cached.status !== 0 && cached.status !== 429 && cached.status < 500;
            if (!isClientOrMissing && !(inspectedV2 && char.characterId !== primaryCharId)) {
                continue;
            }
            const removedEntry = v2RemovedMap[char.characterId];
            const removedName = String(removedEntry?.name || '').trim();
            const hasRealRemovedName = Boolean(removedName && removedName.toLowerCase() !== 'character');
            const spokeAsBot = botSpeakerIds.has(char.characterId);
            if (char.characterId === primaryCharId || spokeAsBot || (removedEntry && (hasRealRemovedName || !inspectedV2))) {
                const existing = v2ActiveMap[char.characterId] || removedEntry || { id: char.characterId, name: char.characterName };
                delete v2ActiveMap[char.characterId];
                v2RemovedMap[char.characterId] = { ...existing, is_deleted: true };
            } else {
                // Non-primary ID with no character node on /api/characters/, no bot messages, and no named removed entry -> persona/user slot
                excludedIds.add(char.characterId);
                delete v2ActiveMap[char.characterId];
                delete v2RemovedMap[char.characterId];
            }
        } else {
            const targetMap = char.characterDeleted && !v2ActiveMap[char.characterId] ? v2RemovedMap : v2ActiveMap;
            const existing = targetMap[char.characterId] || {};
            targetMap[char.characterId] = {
                ...existing,
                id: existing.id ?? cached.node.id ?? char.characterId,
                name: (existing.name && existing.name !== 'Character' ? existing.name : '') || resolvedName || char.characterName,
                full_path: existing.full_path || existing.fullPath || resolvedPath,
                avatar_url: existing.avatar_url || existing.avatar || cached.node.avatar_url || cached.node.max_res_url || '',
            };
        }
    }

    const filteredCharIds = Array.isArray(workingChat.character_ids)
        ? workingChat.character_ids.filter(id => !excludedIds.has(String(id).trim()))
        : workingChat.character_ids;

    return {
        ...workingChat,
        characters: v2ActiveMap,
        removed_characters: v2RemovedMap,
        ...(Array.isArray(filteredCharIds) ? { character_ids: filteredCharIds } : {}),
    };
}

/**
 * Fetches the authenticated user's chats from Chub.ai.
 * @param {string} token Chub session token
 * @param {{ cursor?: string | null, limit?: number }} [options] Pagination options
 * @returns {Promise<{ items: object[], cursor: string | null, hasMore: boolean }>} Chats page
 */
async function fetchChubChats(token, { cursor = null, limit = 20 } = {}) {
    const params = new URLSearchParams({
        count: 'false',
        include_closed: 'true',
        limit: String(limit),
        sort_by: 'updated_at',
        asc: 'false',
    });
    if (cursor) {
        params.set('cursor', String(cursor));
    }

    const headers = {
        'Accept': 'application/json',
        'User-Agent': USER_AGENT,
        'samwise': token,
        'CH-API-KEY': token,
    };

    const response = await fetchWithTimeout(`https://ro.chub.ai/api/core/chats?${params.toString()}`, {
        method: 'GET',
        headers,
    });

    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        throwForUpstreamStatus(response, json, text, 'Chub.ai', { isVerify: true });
    }

    const rawChats = Array.isArray(json?.chats) ? json.chats : [];
    const characterCache = new Map();
    const enrichedChats = await Promise.all(
        rawChats.map(chat => enrichChubChatObject(chat, headers, { characterCache, allowV2Fallback: true })),
    );
    const items = enrichedChats.map(normalizeChubChatItem).filter(Boolean);
    const nextCursor = json?.cursor != null && json.cursor !== '' ? String(json.cursor) : null;
    const hasMore = Boolean(nextCursor && rawChats.length >= limit);

    return { items, cursor: nextCursor, hasMore };
}

/**
 * Fetches a full Chub.ai v2 chat (backfilling any unloaded message bodies) and converts it to JSONL.
 * @param {string} token Chub session token
 * @param {string} chatId Chub chat ID
 * @param {{ userName?: string }} [options] Export options
 * @returns {Promise<ReturnType<typeof buildSillyTavernJsonlFromChubChat>>} Exported JSONL and character metadata
 */
async function fetchChubChatExport(token, chatId, { userName = 'You' } = {}) {
    const headers = {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': USER_AGENT,
        'samwise': token,
        'CH-API-KEY': token,
    };

    const url = `https://gateway.chub.ai/api/core/chats/v2/${encodeURIComponent(String(chatId))}?include_messages=true&include_config=true&include_meta=true`;
    const response = await fetchWithTimeout(url, { method: 'GET', headers });
    const { json, text } = await parseJsonSafe(response);
    if (!response.ok) {
        throwForUpstreamStatus(response, json, text, 'Chub.ai', { isVerify: true });
    }

    const chatMessages = { ...(json?.chatMessages || {}) };
    const missingIds = Object.keys(chatMessages)
        .map(id => Number(id))
        .filter(id => Number.isFinite(id) && (chatMessages[id]?.message == null || chatMessages[id]?.message === ''));

    if (missingIds.length > 0) {
        const contentUrl = `https://gateway.chub.ai/api/core/chats/v2/${encodeURIComponent(String(chatId))}/messages/content`;
        const contentResp = await fetchWithTimeout(contentUrl, {
            method: 'POST',
            headers,
            body: JSON.stringify({ ids: missingIds }),
        });
        const { json: contentJson } = await parseJsonSafe(contentResp);
        if (contentResp.ok && contentJson?.messages && typeof contentJson.messages === 'object') {
            for (const [idKey, msgText] of Object.entries(contentJson.messages)) {
                if (chatMessages[idKey]) {
                    chatMessages[idKey] = {
                        ...chatMessages[idKey],
                        message: msgText,
                    };
                }
            }
        }
    }

    const mainMessages = Object.values(chatMessages).filter(msg => msg && typeof msg === 'object' && msg.is_main);
    const enrichedChat = await enrichChubChatObject(json?.chat, headers, { messages: mainMessages });

    return buildSillyTavernJsonlFromChubChat(
        { ...json, chat: enrichedChat, chatMessages },
        { userName },
    );
}

/**
 * Handles route errors consistently without exposing secret values.
 * @param {import('express').Response} response Express response
 * @param {unknown} error Caught error
 * @param {string} context Context description for server logs
 */
function handleRouteError(response, error, context) {
    if (error instanceof ExternalAccountError) {
        return response.status(error.statusCode).json({
            error: error.message,
            code: error.code,
            expired: error.expired,
            requiresCredentials: error.code === 'MISSING_CREDENTIALS',
        });
    }

    console.error(`${context}:`, error);
    return response.status(500).json({
        error: 'An unexpected server error occurred.',
        code: 'INTERNAL_ERROR',
    });
}

export const router = express.Router();

router.get('/status', (request, response) => {
    try {
        const status = readExternalAccountsStatus(request.user.directories);
        return response.json(status);
    } catch (error) {
        return handleRouteError(response, error, 'Error reading external accounts status');
    }
});

router.post('/:provider/link', async (request, response) => {
    try {
        const config = getProviderConfig(request.params.provider);
        const {
            mode,
            identifier: rawIdentifier,
            username: rawUsername,
            password,
            token: rawToken,
            saveCredentials = false,
        } = request.body || {};

        const secretManager = new SecretManager(request.user.directories);

        if (mode === 'credentials') {
            const identifier = String(rawIdentifier ?? rawUsername ?? '').trim();
            if (!identifier || typeof password !== 'string' || !password) {
                throw new ExternalAccountError('Username/email and password are required.', {
                    statusCode: 400,
                    code: 'MISSING_CREDENTIALS',
                });
            }

            const { token, username, externalUserId = null } = await config.login(identifier, password);
            replaceSecretKey(secretManager, config.tokenKey, token, username || identifier);

            if (saveCredentials) {
                replaceSecretKey(
                    secretManager,
                    config.credentialsKey,
                    JSON.stringify({ identifier, password }),
                    username || identifier,
                );
            } else {
                clearSecretKey(secretManager, config.credentialsKey);
            }

            const account = updateProviderMetadata(request.user.directories, config.id, {
                linked: true,
                username,
                externalUserId,
                authMode: 'credentials',
                hasSavedCredentials: Boolean(saveCredentials),
                lastVerifiedAt: new Date().toISOString(),
                status: 'connected',
                lastError: null,
            });

            return response.json({ provider: config.id, account });
        }

        if (mode === 'token') {
            if (typeof rawToken !== 'string' || !rawToken.trim()) {
                throw new ExternalAccountError('Token is required.', {
                    statusCode: 400,
                    code: 'MISSING_TOKEN',
                });
            }

            const { token, username, externalUserId = null } = await config.verify(rawToken);
            replaceSecretKey(secretManager, config.tokenKey, token, username);
            clearSecretKey(secretManager, config.credentialsKey);

            const account = updateProviderMetadata(request.user.directories, config.id, {
                linked: true,
                username,
                externalUserId,
                authMode: 'token',
                hasSavedCredentials: false,
                lastVerifiedAt: new Date().toISOString(),
                status: 'connected',
                lastError: null,
            });

            return response.json({ provider: config.id, account });
        }

        throw new ExternalAccountError('Invalid authentication mode. Expected "credentials" or "token".', {
            statusCode: 400,
            code: 'INVALID_MODE',
        });
    } catch (error) {
        return handleRouteError(response, error, 'Error linking external account');
    }
});

router.post('/:provider/verify', async (request, response) => {
    try {
        const config = getProviderConfig(request.params.provider);
        const secretManager = new SecretManager(request.user.directories);
        const token = secretManager.readSecret(config.tokenKey);

        if (!token) {
            const account = updateProviderMetadata(request.user.directories, config.id, {
                ...createDefaultAccountState(config.id),
                hasSavedCredentials: Boolean(secretManager.readSecret(config.credentialsKey)),
            });
            return response.status(400).json({
                error: `No ${config.label} account is currently linked.`,
                code: 'NOT_LINKED',
                account,
            });
        }

        try {
            const { username, externalUserId = null } = await config.verify(token);
            const account = updateProviderMetadata(request.user.directories, config.id, {
                linked: true,
                username,
                ...(externalUserId !== null ? { externalUserId } : {}),
                lastVerifiedAt: new Date().toISOString(),
                status: 'connected',
                lastError: null,
            });

            return response.json({ valid: true, expired: false, refreshed: false, account });
        } catch (error) {
            if (error instanceof ExternalAccountError && error.expired) {
                const autoRefresh = Boolean(request.body?.autoRefresh);
                const savedCredentials = readSavedCredentials(secretManager, config.credentialsKey);

                if (autoRefresh && savedCredentials) {
                    const refreshedAccount = await refreshProviderSession(request.user.directories, config.id);
                    return response.json({
                        valid: true,
                        expired: false,
                        refreshed: true,
                        account: refreshedAccount,
                    });
                }

                const account = updateProviderMetadata(request.user.directories, config.id, {
                    linked: true,
                    status: 'expired',
                    lastError: error.message,
                });

                return response.json({
                    valid: false,
                    expired: true,
                    refreshed: false,
                    error: error.message,
                    account,
                });
            }

            throw error;
        }
    } catch (error) {
        return handleRouteError(response, error, 'Error verifying external account');
    }
});

router.post('/:provider/refresh', async (request, response) => {
    try {
        const config = getProviderConfig(request.params.provider);
        const { identifier, username, password, saveCredentials } = request.body || {};

        const account = await refreshProviderSession(request.user.directories, config.id, {
            identifier: identifier ?? username,
            password,
            saveCredentials: Boolean(saveCredentials),
        });

        return response.json({ refreshed: true, account });
    } catch (error) {
        return handleRouteError(response, error, 'Error refreshing external account');
    }
});

router.post('/:provider/unlink', (request, response) => {
    try {
        const config = getProviderConfig(request.params.provider);
        const secretManager = new SecretManager(request.user.directories);

        clearSecretKey(secretManager, config.tokenKey);
        clearSecretKey(secretManager, config.credentialsKey);

        const account = updateProviderMetadata(
            request.user.directories,
            config.id,
            createDefaultAccountState(config.id),
        );

        return response.json({ unlinked: true, account });
    } catch (error) {
        return handleRouteError(response, error, 'Error unlinking external account');
    }
});

/**
 * Validates that a provider is linked and connected, executes `handler`, and handles TOKEN_EXPIRED updates.
 * @param {import('express').Request} request Express request
 * @param {import('express').Response} response Express response
 * @param {string} context Log context on unexpected error
 * @param {(ctx: { config: ReturnType<typeof getProviderConfig>, token: string, currentAccount: any }) => Promise<any>} handler Route handler
 * @returns {Promise<any>}
 */
async function withConnectedProvider(request, response, context, handler) {
    try {
        const config = getProviderConfig(request.params.provider);
        const secretManager = new SecretManager(request.user.directories);
        const token = secretManager.readSecret(config.tokenKey);
        const statusMap = readExternalAccountsStatus(request.user.directories);
        const currentAccount = statusMap[config.id];

        if (!token || !currentAccount?.linked) {
            throw new ExternalAccountError(`No ${config.label} account is currently linked.`, {
                statusCode: 400,
                code: 'NOT_LINKED',
            });
        }

        if (currentAccount.status !== 'connected') {
            throw new ExternalAccountError(`${config.label} account must be verified and connected before using this feature.`, {
                statusCode: 401,
                code: 'TOKEN_EXPIRED',
                expired: true,
            });
        }

        try {
            return await handler({ config, token, currentAccount });
        } catch (error) {
            if (error instanceof ExternalAccountError && error.expired) {
                const account = updateProviderMetadata(request.user.directories, config.id, {
                    linked: true,
                    status: 'expired',
                    lastError: error.message,
                });
                return response.status(401).json({
                    error: error.message,
                    code: error.code,
                    expired: true,
                    account,
                });
            }
            throw error;
        }
    } catch (error) {
        return handleRouteError(response, error, context);
    }
}

router.get('/:provider/favorites', async (request, response) => {
    return withConnectedProvider(request, response, 'Error fetching external account favorites', async ({ config, token, currentAccount }) => {
        const page = Math.max(1, Number.parseInt(String(request.query.page || '1'), 10) || 1);
        const limit = Math.min(50, Math.max(1, Number.parseInt(String(request.query.limit || '24'), 10) || 24));

        if (config.id === EXTERNAL_PROVIDERS.CHUB) {
            const result = await fetchChubFavorites(token, { page, limit });
            return response.json({
                provider: config.id,
                ...result,
            });
        }

        if (config.id === EXTERNAL_PROVIDERS.BOTBOORU) {
            const result = await fetchBotBooruFavorites(token, currentAccount.externalUserId, { page, limit });
            if (result.externalUserId !== null && result.externalUserId !== currentAccount.externalUserId) {
                updateProviderMetadata(request.user.directories, config.id, {
                    externalUserId: result.externalUserId,
                });
            }
            return response.json({
                provider: config.id,
                items: result.items,
                page: result.page,
                limit: result.limit,
                total: result.total,
                hasMore: result.hasMore,
            });
        }

        throw new ExternalAccountError(`Favorites are not supported for ${config.label}.`, {
            statusCode: 400,
            code: 'UNSUPPORTED_PROVIDER',
        });
    });
});

router.get('/:provider/chats', async (request, response) => {
    return withConnectedProvider(request, response, 'Error fetching external account chats', async ({ config, token }) => {
        if (config.id !== EXTERNAL_PROVIDERS.CHUB) {
            throw new ExternalAccountError(`Chat import is not supported for ${config.label}.`, {
                statusCode: 400,
                code: 'UNSUPPORTED_PROVIDER',
            });
        }

        const cursor = request.query.cursor ? String(request.query.cursor) : null;
        const limit = Math.min(50, Math.max(1, Number.parseInt(String(request.query.limit || '20'), 10) || 20));
        const result = await fetchChubChats(token, { cursor, limit });

        return response.json({
            provider: config.id,
            ...result,
        });
    });
});

router.post('/:provider/chats/:chatId/export', async (request, response) => {
    return withConnectedProvider(request, response, 'Error exporting external account chat', async ({ config, token }) => {
        if (config.id !== EXTERNAL_PROVIDERS.CHUB) {
            throw new ExternalAccountError(`Chat import is not supported for ${config.label}.`, {
                statusCode: 400,
                code: 'UNSUPPORTED_PROVIDER',
            });
        }

        const chatId = String(request.params.chatId || '').trim();
        if (!chatId) {
            throw new ExternalAccountError('Chat ID is required.', {
                statusCode: 400,
                code: 'MISSING_CHAT_ID',
            });
        }

        const userName = String(request.body?.userName || 'You').trim() || 'You';
        const exported = await fetchChubChatExport(token, chatId, { userName });

        return response.json({
            provider: config.id,
            ...exported,
        });
    });
});

router.get('/:provider/thumbnail', async (request, response) => {
    try {
        const config = getProviderConfig(request.params.provider);
        const parsedUrl = validateThumbnailUrlForProvider(config.id, String(request.query.url || ''));
        if (!parsedUrl) {
            return response.status(400).json({
                error: 'Invalid or disallowed thumbnail URL.',
                code: 'INVALID_THUMBNAIL_URL',
            });
        }

        const headers = {
            'Accept': 'image/*,*/*;q=0.8',
            'User-Agent': USER_AGENT,
        };

        const host = parsedUrl.hostname.toLowerCase();
        if (config.id === EXTERNAL_PROVIDERS.CHUB && (host === 'chub.ai' || host.endsWith('.chub.ai'))) {
            Object.assign(headers, getChubAuthHeaders(request.user.directories));
        } else if (config.id === EXTERNAL_PROVIDERS.BOTBOORU && (host === 'botbooru.com' || host.endsWith('.botbooru.com'))) {
            Object.assign(headers, getBotBooruAuthHeaders(request.user.directories));
        }

        const upstream = await fetchWithTimeout(parsedUrl.toString(), { method: 'GET', headers }, 10000);
        if (!upstream.ok) {
            return response.sendStatus(upstream.status === 404 ? 404 : 502);
        }

        const contentType = upstream.headers.get('content-type') || '';
        if (!contentType.toLowerCase().startsWith('image/')) {
            return response.sendStatus(415);
        }

        const buffer = Buffer.from(await upstream.arrayBuffer());
        response.set('Content-Type', contentType);
        response.set('Cache-Control', 'private, max-age=300');
        return response.send(buffer);
    } catch (error) {
        return handleRouteError(response, error, 'Error proxying external account thumbnail');
    }
});
