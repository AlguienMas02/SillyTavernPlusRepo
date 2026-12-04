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
        return { token: verified.token, username: verified.username || identifier };
    } catch (error) {
        if (error instanceof ExternalAccountError && error.expired) {
            throw error;
        }
        return {
            token: accessToken,
            username: String(json?.username || identifier).trim(),
        };
    }
}

/**
 * Verifies a BotBooru Bearer JWT token.
 * @param {string} rawToken Token to verify
 * @returns {Promise<{ token: string, username: string }>} Normalized token and username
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

    const username = String(json?.username || json?.name || json?.handle || json?.email || '').trim();
    const hasIdentity = Boolean(username || json?.id || json?.user_id);

    if (!json || !hasIdentity) {
        throw new ExternalAccountError('BotBooru session token is invalid or has expired.', {
            statusCode: 401,
            code: 'TOKEN_EXPIRED',
            expired: true,
        });
    }

    return { token, username: username || 'BotBooru User' };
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
        const { token, username } = await config.login(identifier, password);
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

            const { token, username } = await config.login(identifier, password);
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

            const { token, username } = await config.verify(rawToken);
            replaceSecretKey(secretManager, config.tokenKey, token, username);
            clearSecretKey(secretManager, config.credentialsKey);

            const account = updateProviderMetadata(request.user.directories, config.id, {
                linked: true,
                username,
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
            const { username } = await config.verify(token);
            const account = updateProviderMetadata(request.user.directories, config.id, {
                linked: true,
                username,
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
