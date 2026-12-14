import { characters, default_avatar, getCharacters, getRequestHeaders, getThumbnailUrl, importCharacterChat, name1, this_chid } from '../script.js';
import { DEFAULT_AUTO_MODE_DELAY, group_activation_strategy, group_generation_mode, groups } from './group-chats.js';
import { t } from './i18n.js';
import { POPUP_RESULT, POPUP_TYPE, Popup } from './popup.js';
import { compressRequest } from './request-compression.js';
import { humanizedDateTime } from './RossAscends-mods.js';
import { readSecretState } from './secrets.js';
import { renderTemplateAsync } from './templates.js';
import { copyText, getUniqueName, importFromExternalUrl, uuidv4 } from './utils.js';
import { accountStorage } from './util/AccountStorage.js';

const EXTERNAL_ACCOUNTS_API = '/api/accounts/external';
const IMPORTED_FAVORITES_STORAGE_KEY = 'ExternalAccounts_ImportedFavorites';

/**
 * Provider metadata and helper snippets for UI rendering.
 */
const PROVIDER_META = {
    chub: {
        id: 'chub',
        name: 'Chub.ai',
        domain: 'chub.ai',
        siteUrl: 'https://chub.ai',
        get identifierPlaceholder() { return t`username or email@example.com`; },
        get tokenLabel() { return 'URQL_TOKEN / samwise:'; },
        get tokenPlaceholder() { return t`Paste your URQL_TOKEN / samwise token here...`; },
        get credentialsHint() { return t`If you sign in to Chub.ai using Google, GitHub, or Apple OAuth, switch to the "Direct Token" tab.`; },
        get tokenHint() { return t`Works with all Chub.ai accounts, including Google/GitHub/Apple OAuth logins.`; },
        get bookmarkletLabel() { return t`Copy Chub Token`; },
        get bookmarkletInstructions() { return t`1. Drag the bookmarklet button below to your bookmarks bar. 2. Open chub.ai while logged in and click it. 3. Paste the copied token above.`; },
        bookmarkletCode: 'javascript:(()=>{try{const t=localStorage.getItem(\'URQL_TOKEN\')||localStorage.getItem(\'samwise\')||(document.cookie.match(/(?:^|;\\s*)(?:URQL_TOKEN|samwise)=([^;]+)/)?.[1]||\'\');if(!t){alert(\'No Chub.ai token found. Make sure you are logged in on chub.ai.\');return;}const c=decodeURIComponent(t).replace(/^"|"$/g,\'\');navigator.clipboard.writeText(c).then(()=>alert(\'Chub.ai token copied to clipboard!\')).catch(()=>prompt(\'Copy your Chub.ai token:\',c));}catch(e){alert(\'Failed to read token: \'+e.message);}})();',
        consoleSnippet: '(() => { const t = localStorage.getItem(\'URQL_TOKEN\') || localStorage.getItem(\'samwise\') || (document.cookie.match(/(?:^|;\\s*)(?:URQL_TOKEN|samwise)=([^;]+)/)?.[1] || \'\'); if (!t) { console.warn(\'No Chub.ai token found. Make sure you are logged in on chub.ai.\'); return; } const c = decodeURIComponent(t).replace(/^"|"$/g, \'\'); if (typeof copy === \'function\') { copy(c); console.log(\'Chub.ai token copied to clipboard!\'); } else { console.log(c); } })();',
    },
    botbooru: {
        id: 'botbooru',
        name: 'BotBooru',
        domain: 'botbooru.com',
        siteUrl: 'https://botbooru.com',
        get identifierPlaceholder() { return t`username or email@example.com`; },
        get tokenLabel() { return t`Access Token (Bearer JWT):`; },
        get tokenPlaceholder() { return t`Paste your BotBooru access token here...`; },
        get credentialsHint() { return t`Logs in directly with your BotBooru username/email and password.`; },
        get tokenHint() { return t`Fallback option: paste an existing BotBooru Bearer JWT (access_token).`; },
        get bookmarkletLabel() { return t`Copy BotBooru Token`; },
        get bookmarkletInstructions() { return t`1. Drag the bookmarklet button below to your bookmarks bar. 2. Open botbooru.com while logged in and click it. 3. Paste the copied token above.`; },
        bookmarkletCode: 'javascript:(()=>{try{const keys=[\'access_token\',\'token\',\'auth_token\',\'jwt\'];let t=\'\';for(const k of keys){t=localStorage.getItem(k)||sessionStorage.getItem(k);if(t)break;}if(!t){const m=document.cookie.match(/(?:^|;\\s*)(?:access_token|token)=([^;]+)/);if(m)t=m[1];}if(!t){alert(\'No BotBooru token found. Make sure you are logged in on botbooru.com.\');return;}const c=decodeURIComponent(t).replace(/^"|"$/g,\'\');navigator.clipboard.writeText(c).then(()=>alert(\'BotBooru token copied to clipboard!\')).catch(()=>prompt(\'Copy your BotBooru token:\',c));}catch(e){alert(\'Failed to read token: \'+e.message);}})();',
        consoleSnippet: '(() => { const keys = [\'access_token\', \'token\', \'auth_token\', \'jwt\']; let t = \'\'; for (const k of keys) { t = localStorage.getItem(k) || sessionStorage.getItem(k); if (t) break; } if (!t) { const m = document.cookie.match(/(?:^|;\\s*)(?:access_token|token)=([^;]+)/); if (m) t = m[1]; } if (!t) { console.warn(\'No BotBooru token found. Make sure you are logged in on botbooru.com.\'); return; } const c = decodeURIComponent(t).replace(/^"|"$/g, \'\'); if (typeof copy === \'function\') { copy(c); console.log(\'BotBooru token copied to clipboard!\'); } else { console.log(c); } })();',
    },
};

/**
 * Fetches JSON from an external accounts API endpoint and normalizes errors.
 * @param {string} path Relative endpoint path
 * @param {RequestInit} [options] Fetch options
 * @returns {Promise<any>} Parsed JSON payload
 */
async function requestExternalAccountsApi(path, options = {}) {
    const response = await fetch(`${EXTERNAL_ACCOUNTS_API}${path}`, {
        ...options,
        headers: {
            ...getRequestHeaders({ omitContentType: !options.body }),
            ...(options.headers || {}),
        },
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const error = new Error(data?.error || `Request failed (${response.status})`);
        error.code = data?.code;
        error.status = response.status;
        error.data = data;
        throw error;
    }

    return data;
}

/**
 * Gets the status of all external accounts for the current user.
 * @returns {Promise<Record<string, any>>} Status map keyed by provider
 */
export async function getExternalAccountsStatus() {
    return await requestExternalAccountsApi('/status', { method: 'GET' });
}

/**
 * Links an external account using credentials or a direct token.
 * @param {string} provider Provider identifier
 * @param {object} payload Link payload
 * @returns {Promise<any>} Link response
 */
export async function linkExternalAccount(provider, payload) {
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/link`, {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

/**
 * Verifies the active session token of an external account.
 * @param {string} provider Provider identifier
 * @param {object} [options] Verification options
 * @param {boolean} [options.autoRefresh=false] Whether to auto-refresh if expired and credentials are saved
 * @returns {Promise<any>} Verification response
 */
export async function verifyExternalAccount(provider, { autoRefresh = false } = {}) {
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/verify`, {
        method: 'POST',
        body: JSON.stringify({ autoRefresh }),
    });
}

/**
 * Renews the active session token for an external account.
 * @param {string} provider Provider identifier
 * @param {object} [payload] Optional credentials override
 * @returns {Promise<any>} Refresh response
 */
export async function refreshExternalAccount(provider, payload = {}) {
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/refresh`, {
        method: 'POST',
        body: JSON.stringify(payload),
    });
}

/**
 * Unlinks an external account and deletes its stored secrets.
 * @param {string} provider Provider identifier
 * @returns {Promise<any>} Unlink response
 */
export async function unlinkExternalAccount(provider) {
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/unlink`, {
        method: 'POST',
    });
}

/**
 * Fetches favorite character cards for a connected external account provider.
 * @param {string} provider Provider identifier
 * @param {object} [options] Pagination options
 * @param {number} [options.page=1] Page number (1-indexed)
 * @param {number} [options.limit=24] Page size
 * @returns {Promise<{ provider: string, items: object[], page: number, limit: number, total: number | null, hasMore: boolean }>} Favorites payload
 */
export async function getExternalAccountFavorites(provider, { page = 1, limit = 24 } = {}) {
    const params = new URLSearchParams({
        page: String(page),
        limit: String(limit),
    });
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/favorites?${params.toString()}`, {
        method: 'GET',
    });
}

/**
 * Builds the server proxy URL for an external card thumbnail image.
 * @param {string} provider Provider identifier
 * @param {string} imageUrl Upstream image URL
 * @returns {string} Proxy URL or empty string if no image URL
 */
export function getExternalThumbnailProxyUrl(provider, imageUrl) {
    if (!imageUrl) {
        return '';
    }
    const params = new URLSearchParams({ url: imageUrl });
    return `${EXTERNAL_ACCOUNTS_API}/${encodeURIComponent(provider)}/thumbnail?${params.toString()}`;
}

/**
 * Fetches saved chats for a connected external account provider (Chub.ai).
 * @param {string} provider Provider identifier
 * @param {object} [options] Pagination options
 * @param {string | null} [options.cursor=null] Cursor for next page
 * @param {number} [options.limit=20] Page size
 * @returns {Promise<{ provider: string, items: object[], cursor: string | null, hasMore: boolean }>} Chats payload
 */
export async function getExternalAccountChats(provider, { cursor = null, limit = 20 } = {}) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) {
        params.set('cursor', cursor);
    }
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/chats?${params.toString()}`, {
        method: 'GET',
    });
}

/**
 * Exports a Chub.ai chat into SillyTavern JSONL format with character metadata.
 * @param {string} provider Provider identifier
 * @param {string} chatId External chat ID
 * @param {{ userName?: string }} [options] Export options
 * @returns {Promise<any>} Exported chat JSONL and character metadata
 */
export async function exportExternalAccountChat(provider, chatId, { userName = 'You' } = {}) {
    return await requestExternalAccountsApi(`/${encodeURIComponent(provider)}/chats/${encodeURIComponent(chatId)}/export`, {
        method: 'POST',
        body: JSON.stringify({ userName }),
    });
}

/**
 * Matches a Chub chat's character against locally imported SillyTavern characters.
 * Prioritizes exact Chub ID and full_path metadata, falling back to name candidates.
 * @param {any[]} localCharacters SillyTavern characters array
 * @param {{ characterId?: string, characterFullPath?: string, characterName?: string }} target Target Chub character info
 * @returns {{ matchType: 'exact_id' | 'exact_path' | 'name_candidate' | 'none', character: any | null, candidates: any[] }}
 */
export function findLocalCharacterForChubChat(localCharacters, { characterId = '', characterFullPath = '', characterName = '' } = {}) {
    const list = Array.isArray(localCharacters) ? localCharacters : [];
    const normalizedId = String(characterId || '').trim();
    const normalizedPath = String(characterFullPath || '').trim().toLowerCase();
    const normalizedName = String(characterName || '').trim().toLowerCase();

    if (normalizedId) {
        const byId = list.find(char => {
            const chubId = char?.data?.extensions?.chub?.id;
            return chubId != null && String(chubId).trim() === normalizedId;
        });
        if (byId) {
            return { matchType: 'exact_id', character: byId, candidates: [byId] };
        }
    }

    if (normalizedPath) {
        const byPath = list.find(char => {
            const fullPath = char?.data?.extensions?.chub?.full_path;
            return fullPath && String(fullPath).trim().toLowerCase() === normalizedPath;
        });
        if (byPath) {
            return { matchType: 'exact_path', character: byPath, candidates: [byPath] };
        }
    }

    if (normalizedName) {
        const byName = list.filter(char => {
            if (String(char?.name || '').trim().toLowerCase() !== normalizedName) {
                return false;
            }
            const charChubId = char?.data?.extensions?.chub?.id;
            const charFullPath = char?.data?.extensions?.chub?.full_path;
            if (normalizedId && charChubId != null && String(charChubId).trim() !== normalizedId) {
                return false;
            }
            if (normalizedPath && charFullPath && String(charFullPath).trim().toLowerCase() !== normalizedPath) {
                return false;
            }
            return true;
        });
        if (byName.length > 0) {
            return { matchType: 'name_candidate', character: byName[0], candidates: byName };
        }
    }

    return { matchType: 'none', character: null, candidates: [] };
}

/**
 * Reads the persisted map of imported favorite keys -> SillyTavern avatar filenames from accountStorage.
 * @returns {Record<string, string>}
 */
function getImportedFavoritesMap() {
    try {
        const raw = accountStorage.getItem(IMPORTED_FAVORITES_STORAGE_KEY);
        if (!raw) {
            return {};
        }
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

/**
 * Persists an imported favorite's SillyTavern avatar filename in accountStorage.
 * @param {string} provider Provider identifier
 * @param {string} itemKey Favorite item key
 * @param {string} avatarFileName Imported character avatar filename
 */
function rememberImportedFavorite(provider, itemKey, avatarFileName) {
    if (!provider || !itemKey || !avatarFileName) {
        return;
    }
    const map = getImportedFavoritesMap();
    map[`${provider}:${itemKey}`] = avatarFileName;
    try {
        accountStorage.setItem(IMPORTED_FAVORITES_STORAGE_KEY, JSON.stringify(map));
    } catch (error) {
        console.warn('Failed to persist imported favorite state:', error);
    }
}

/**
 * Matches a favorite card item (Chub.ai or BotBooru) against locally imported SillyTavern characters.
 * Checks provider metadata (extensions.chub / extensions.botbooru), persisted import avatars still present locally,
 * and falls back to name candidates.
 * @param {any[]} localCharacters SillyTavern characters array
 * @param {string} provider Provider identifier ('chub' | 'botbooru')
 * @param {{ id?: string, name?: string, importTarget?: string, siteUrl?: string }} item Favorite item descriptor
 * @param {Record<string, string>} [importedAvatarsMap={}] Optional persisted map of `${provider}:${key}` -> avatar
 * @returns {{ matchType: 'exact_id' | 'exact_path' | 'name_candidate' | 'none', character: any | null, candidates: any[] }}
 */
export function findLocalCharacterForFavorite(localCharacters, provider, item, importedAvatarsMap = {}) {
    const list = Array.isArray(localCharacters) ? localCharacters : [];
    const normalizedId = String(item?.id || '').trim();
    const itemKey = String(item?.importTarget || item?.id || '').trim();

    if (provider === 'chub') {
        const chubMatch = findLocalCharacterForChubChat(list, {
            characterId: normalizedId,
            characterFullPath: item?.importTarget || '',
            characterName: item?.name || '',
        });
        if (chubMatch.matchType === 'exact_id' || chubMatch.matchType === 'exact_path') {
            return chubMatch;
        }

        const rememberedAvatar = itemKey ? importedAvatarsMap[`${provider}:${itemKey}`] : '';
        if (rememberedAvatar) {
            const byAvatar = list.find(char => char?.avatar === rememberedAvatar);
            if (byAvatar) {
                return { matchType: 'exact_path', character: byAvatar, candidates: [byAvatar] };
            }
        }

        return chubMatch;
    }

    if (provider === 'botbooru') {
        if (normalizedId) {
            const byId = list.find(char => {
                const bbId = char?.data?.extensions?.botbooru?.id;
                return bbId != null && String(bbId).trim() === normalizedId;
            });
            if (byId) {
                return { matchType: 'exact_id', character: byId, candidates: [byId] };
            }
        }

        const targetUrls = [item?.siteUrl, item?.importTarget]
            .map(v => String(v || '').trim().toLowerCase())
            .filter(Boolean);
        if (targetUrls.length > 0) {
            const byUrl = list.find(char => {
                const bbUrl = String(char?.data?.extensions?.botbooru?.url || '').trim().toLowerCase();
                const sourceUrl = String(char?.data?.extensions?.source_url || '').trim().toLowerCase();
                return (bbUrl && targetUrls.includes(bbUrl)) || (sourceUrl && targetUrls.includes(sourceUrl));
            });
            if (byUrl) {
                return { matchType: 'exact_path', character: byUrl, candidates: [byUrl] };
            }
        }

        const rememberedAvatar = itemKey ? importedAvatarsMap[`${provider}:${itemKey}`] : '';
        if (rememberedAvatar) {
            const byAvatar = list.find(char => char?.avatar === rememberedAvatar);
            if (byAvatar) {
                return { matchType: 'exact_path', character: byAvatar, candidates: [byAvatar] };
            }
        }

        const normalizedName = String(item?.name || '').trim().toLowerCase();
        if (normalizedName) {
            const byName = list.filter(char => {
                if (String(char?.name || '').trim().toLowerCase() !== normalizedName) {
                    return false;
                }
                const bbId = char?.data?.extensions?.botbooru?.id;
                if (normalizedId && bbId != null && String(bbId).trim() !== normalizedId) {
                    return false;
                }
                return true;
            });
            if (byName.length > 0) {
                return { matchType: 'name_candidate', character: byName[0], candidates: byName };
            }
        }
    }

    return { matchType: 'none', character: null, candidates: [] };
}

/**
 * Builds a canonical Chub character URL for importFromExternalUrl so character slugs are never misclassified.
 * @param {string} target Full path (creator/slug) or URL
 * @returns {string} Canonical Chub character URL
 */
function buildChubCharacterImportUrl(target) {
    const trimmed = String(target || '').trim();
    if (!trimmed) {
        return '';
    }
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }
    return `https://chub.ai/characters/${trimmed.replace(/^\/+/, '')}`;
}

/**
 * Builds SillyTavern group chat header + messages from an exported Chub chat and resolved local characters.
 * @param {any} exported Exported Chub chat payload
 * @param {any[]} localCharacters SillyTavern characters array
 * @param {Map<string, string>} resolvedAvatarByChubKey Map from Chub lookup key ('id:...', 'path:...', 'name:...', 'primary') to SillyTavern avatar filename
 * @param {{ userName?: string, integrity?: string, genIdBase?: number }} [options] Formatting options
 * @returns {{ chatHeader: object, groupMessages: object[] }}
 */
export function buildGroupChatPayloadFromChubExport(
    exported,
    localCharacters,
    resolvedAvatarByChubKey,
    { userName = 'You', integrity = uuidv4(), genIdBase = Date.now() } = {},
) {
    const charByAvatar = new Map(
        (Array.isArray(localCharacters) ? localCharacters : [])
            .filter(c => c?.avatar)
            .map(c => [c.avatar, c]),
    );

    const resolveMessageCharacter = (msg) => {
        const speakerId = msg?.speakerCharacterId != null ? String(msg.speakerCharacterId).trim() : '';
        const speakerPath = String(msg?.speakerFullPath || '').trim().toLowerCase();
        const speakerName = String(msg?.name || '').trim().toLowerCase();

        const avatar = (speakerId && resolvedAvatarByChubKey.get(`id:${speakerId}`))
            || (speakerPath && resolvedAvatarByChubKey.get(`path:${speakerPath}`))
            || (speakerName && resolvedAvatarByChubKey.get(`name:${speakerName}`))
            || (!speakerId && !speakerPath && (!speakerName || speakerName === 'character') ? resolvedAvatarByChubKey.get('primary') : null)
            || null;

        return avatar ? (charByAvatar.get(avatar) || null) : null;
    };

    const chatHeader = {
        chat_metadata: {
            ...(exported?.header?.chat_metadata && typeof exported.header.chat_metadata === 'object' ? exported.header.chat_metadata : {}),
            integrity,
            tainted: true,
        },
        user_name: 'unused',
        character_name: 'unused',
    };

    const rawMessages = Array.isArray(exported?.messages) ? exported.messages : [];
    const groupMessages = rawMessages.map((msg, index) => {
        const isUser = Boolean(msg?.is_user);
        const isSystem = Boolean(msg?.is_system);
        const content = String(msg?.mes ?? '');
        const swipes = Array.isArray(msg?.swipes) && msg.swipes.length > 0 ? msg.swipes : [content];
        const swipeId = Number.isInteger(msg?.swipe_id) ? msg.swipe_id : 0;
        const sendDate = msg?.send_date || new Date().toISOString();

        if (isUser || isSystem) {
            return {
                name: isUser ? (msg?.name || userName) : (msg?.name || 'System'),
                is_user: isUser,
                is_system: isSystem,
                send_date: sendDate,
                mes: content,
                swipes,
                swipe_id: swipeId,
                extra: { ...(msg?.extra && typeof msg.extra === 'object' ? msg.extra : {}) },
            };
        }

        const resolvedChar = resolveMessageCharacter(msg);
        if (resolvedChar) {
            return {
                name: resolvedChar.name,
                is_user: false,
                is_system: false,
                send_date: sendDate,
                mes: content,
                swipes,
                swipe_id: swipeId,
                original_avatar: resolvedChar.avatar,
                force_avatar: resolvedChar.avatar !== 'none'
                    ? getThumbnailUrl('avatar', resolvedChar.avatar)
                    : default_avatar,
                extra: {
                    ...(msg?.extra && typeof msg.extra === 'object' ? msg.extra : {}),
                    gen_id: genIdBase + index,
                },
            };
        }

        return {
            name: msg?.name || 'Character',
            is_user: false,
            is_system: false,
            send_date: sendDate,
            mes: content,
            swipes,
            swipe_id: swipeId,
            force_avatar: default_avatar,
            extra: {
                ...(msg?.extra && typeof msg.extra === 'object' ? msg.extra : {}),
                gen_id: genIdBase + index,
            },
        };
    });

    return { chatHeader, groupMessages };
}

/**
 * Formats an ISO timestamp for display in the account card.
 * @param {string | null | undefined} isoDate ISO timestamp
 * @returns {string} Localized date string
 */
function formatVerifiedTime(isoDate) {
    if (!isoDate) {
        return '';
    }
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) {
        return '';
    }
    return parsed.toLocaleString();
}

/**
 * Renders the state of a single external account card.
 * @param {JQuery} card Card jQuery element
 * @param {object} state Account status object from the backend
 */
function renderAccountCard(card, state) {
    const linked = Boolean(state?.linked);
    const status = state?.status || (linked ? 'connected' : 'unlinked');
    const badge = card.find('.externalAccountBadge');
    const usernameEl = card.find('.externalAccountUsername');
    const detailsEl = card.find('.externalAccountDetails');
    const errorEl = card.find('.externalAccountLastError');

    badge.removeClass('status-connected status-expired status-unlinked');

    if (!linked) {
        badge.addClass('status-unlinked').text(t`Not linked`);
        usernameEl.text(t`No account linked`);
        detailsEl.text('');
    } else if (status === 'expired') {
        badge.addClass('status-expired').text(t`Session expired`);
        usernameEl.text(state.username ? `@${state.username}` : t`Linked`);
    } else {
        badge.addClass('status-connected').text(t`Connected`);
        usernameEl.text(state.username ? `@${state.username}` : t`Linked`);
    }

    if (linked) {
        const metaParts = [];
        const modeLabel = state.authMode === 'credentials'
            ? (state.hasSavedCredentials ? t`Login (1-click renew enabled)` : t`Login`)
            : t`Direct Token`;
        metaParts.push(modeLabel);

        const verifiedText = formatVerifiedTime(state.lastVerifiedAt);
        if (verifiedText) {
            metaParts.push(t`Verified: ${verifiedText}`);
        }
        detailsEl.text(metaParts.join(' • '));
    }

    if (state?.lastError && status === 'expired') {
        errorEl.text(state.lastError).show();
    } else {
        errorEl.text('').hide();
    }

    card.find('.externalAccountLinkLabel').text(linked ? t`Edit` : t`Link`);
    card.find('[data-action="verify"]').toggle(linked);
    card.find('[data-action="refresh"]').toggle(linked);
    card.find('[data-action="unlink"]').toggle(linked);
}

/**
 * Opens the link/edit/renew modal for an external account provider.
 * @param {string} provider Provider identifier
 * @param {object | null} currentState Current account status
 * @param {object} [options] Modal options
 * @param {'credentials'|'token'} [options.initialMode] Initial tab mode
 * @param {string} [options.bannerMessage] Optional informational banner shown at top of modal
 * @param {boolean} [options.isRenew=false] Whether the modal was opened to renew a token
 * @returns {Promise<object | null>} Updated account state if linked/renewed, else null
 */
async function openLinkAccountModal(provider, currentState, { initialMode, bannerMessage, isRenew = false } = {}) {
    const meta = PROVIDER_META[provider];
    if (!meta) {
        return null;
    }

    const title = isRenew
        ? t`Renew ${meta.name} Session`
        : (currentState?.linked ? t`Edit ${meta.name} Account` : t`Link ${meta.name} Account`);

    const template = $(await renderTemplateAsync('externalAccountLink', {
        title,
        domain: meta.domain,
        siteUrl: meta.siteUrl,
        identifierPlaceholder: meta.identifierPlaceholder,
        credentialsHint: meta.credentialsHint,
        tokenLabel: meta.tokenLabel,
        tokenPlaceholder: meta.tokenPlaceholder,
        tokenHint: meta.tokenHint,
        bookmarkletLabel: meta.bookmarkletLabel,
        bookmarkletInstructions: meta.bookmarkletInstructions,
    }));

    // Assign javascript: href after DOMPurify sanitization so the draggable bookmarklet works
    const bookmarkletLink = template.find('.externalAccountBookmarklet');
    bookmarkletLink.attr('href', meta.bookmarkletCode);
    bookmarkletLink.on('click', (event) => {
        event.preventDefault();
        toastr.info(t`Drag this button to your bookmarks bar, then click it while logged in on ${meta.domain}.`);
    });

    template.find('[data-action="copy-console-snippet"]').on('click', async () => {
        await copyText(meta.consoleSnippet);
        toastr.success(t`Console command copied! Paste it in the ${meta.domain} DevTools console.`);
    });

    if (bannerMessage) {
        template.find('.externalAccountInfoBanner').text(bannerMessage).show();
    }

    if (currentState?.username && currentState.authMode === 'credentials') {
        template.find('input[name="identifier"]').val(currentState.username);
    }
    if (currentState?.hasSavedCredentials) {
        template.find('input[name="saveCredentials"]').prop('checked', true);
    }

    let activeMode = initialMode || (currentState?.authMode === 'token' ? 'token' : 'credentials');
    const errorBox = template.find('.externalAccountFormError');

    const switchMode = (mode) => {
        activeMode = mode;
        template.find('.externalAccountTabs [data-mode]').each(function () {
            $(this).toggleClass('active', $(this).data('mode') === mode);
        });
        template.find('.externalAccountTabPanel').each(function () {
            $(this).toggle($(this).data('panel') === mode);
        });
        errorBox.hide().text('');
    };

    template.find('.externalAccountTabs [data-mode]').on('click', function () {
        const mode = String($(this).data('mode'));
        switchMode(mode);
    });

    switchMode(activeMode);

    let updatedAccount = null;
    let isSubmitting = false;

    const okLabel = isRenew ? t`Renew` : t`Connect`;
    const popup = new Popup(template, POPUP_TYPE.CONFIRM, '', {
        okButton: okLabel,
        cancelButton: t`Cancel`,
        wide: false,
        large: false,
        allowVerticalScrolling: true,
        onClosing: async (dlgPopup) => {
            if (dlgPopup.result !== POPUP_RESULT.AFFIRMATIVE) {
                return true;
            }

            if (isSubmitting) {
                return false;
            }

            errorBox.hide().text('');

            let payload;
            if (activeMode === 'credentials') {
                const identifier = String(template.find('input[name="identifier"]').val() || '').trim();
                const password = String(template.find('input[name="password"]').val() || '');
                const saveCredentials = template.find('input[name="saveCredentials"]').is(':checked');

                if (!identifier || !password) {
                    errorBox.text(t`Please enter both your username/email and password.`).show();
                    return false;
                }

                payload = { mode: 'credentials', identifier, password, saveCredentials };
            } else {
                const token = String(template.find('textarea[name="token"]').val() || '').trim();
                if (!token) {
                    errorBox.text(t`Please paste a valid token.`).show();
                    return false;
                }

                payload = { mode: 'token', token };
            }

            isSubmitting = true;
            const okBtn = $(dlgPopup.okButton);
            okBtn.addClass('disabled').text(t`Connecting…`);

            try {
                const response = isRenew && activeMode === 'credentials'
                    ? await refreshExternalAccount(provider, {
                        identifier: payload.identifier,
                        password: payload.password,
                        saveCredentials: payload.saveCredentials,
                    })
                    : await linkExternalAccount(provider, payload);

                updatedAccount = response.account;
                await readSecretState();
                toastr.success(
                    t`${meta.name} linked as @${updatedAccount?.username || 'user'}.`,
                    t`Account Connected`,
                );
                return true;
            } catch (error) {
                errorBox.text(error?.message || t`Failed to connect account.`).show();
                return false;
            } finally {
                isSubmitting = false;
                okBtn.removeClass('disabled').text(okLabel);
            }
        },
    });

    template.find('form.externalAccountForm').on('submit', (event) => {
        event.preventDefault();
        popup.completeAffirmative();
    });

    await popup.show();
    return updatedAccount;
}

/**
 * Initializes the External Accounts section inside the User Profile modal.
 * @param {JQuery} profileTemplate Root jQuery element of userProfile.html
 * @returns {Promise<void>}
 */
export async function initExternalAccountsSection(profileTemplate) {
    const section = profileTemplate.find('.externalAccountsSection');
    const toolsSection = profileTemplate.find('.externalAccountToolsSection');
    if (section.length === 0) {
        return;
    }

    /** @type {Record<string, any>} */
    let statusMap = {};
    /** @type {{ provider: string, kind: 'favorites' | 'chats' } | null} */
    let activeTool = null;
    /** @type {Record<string, { items: any[], page: number, cursor: string | null, hasMore: boolean, total: number | null, loading: boolean, loaded: boolean, error: string, importedKeys: Set<string>, importingKeys: Set<string> }>} */
    const toolStateByKey = {};

    const getToolKey = (provider, kind) => `${provider}:${kind}`;

    const isProviderConnected = (provider) => {
        const state = statusMap[provider];
        return Boolean(state?.linked && state?.status === 'connected');
    };

    const getToolState = (provider, kind) => {
        const key = getToolKey(provider, kind);
        if (!toolStateByKey[key]) {
            toolStateByKey[key] = {
                items: [],
                page: 0,
                cursor: null,
                hasMore: false,
                total: null,
                loading: false,
                loaded: false,
                error: '',
                importedKeys: new Set(),
                importingKeys: new Set(),
            };
        }
        return toolStateByKey[key];
    };

    const clearProviderToolCache = (provider) => {
        delete toolStateByKey[getToolKey(provider, 'favorites')];
        delete toolStateByKey[getToolKey(provider, 'chats')];
    };

    const resolveChubCharacterEntry = async (targetChar, { allowMissingDeleted = false } = {}) => {
        if (characters.length === 0) {
            await getCharacters();
        }

        const match = findLocalCharacterForChubChat(characters, targetChar);
        if (match.matchType === 'exact_id' || match.matchType === 'exact_path') {
            return { avatar: match.character.avatar, autoImportedCharacter: false, deletedUnavailable: false };
        }

        const canDownloadFromChub = Boolean(targetChar.characterFullPath && !targetChar.characterDeleted);

        if (match.matchType === 'name_candidate') {
            const candidate = match.character;
            if (canDownloadFromChub) {
                const msg = t`Found an existing local character "${candidate.name}" without Chub ID metadata. Do you want to import the chat into "${candidate.name}", or import the original Chub card first?`;
                const popup = new Popup(msg, POPUP_TYPE.CONFIRM, '', {
                    okButton: t`Use Existing`,
                    cancelButton: t`Cancel`,
                    customButtons: [{ text: t`Import Chub Card`, result: POPUP_RESULT.CUSTOM1 }],
                });
                const choice = await popup.show();
                if (choice === POPUP_RESULT.AFFIRMATIVE) {
                    return { avatar: candidate.avatar, autoImportedCharacter: false, deletedUnavailable: false };
                }
                if (choice !== POPUP_RESULT.CUSTOM1) {
                    return null;
                }
            } else {
                const confirmed = await Popup.show.confirm(
                    t`Use Existing Character`,
                    t`The original Chub character is unavailable, but "${candidate.name}" exists locally. Import this chat into "${candidate.name}"?`,
                );
                if (!confirmed) {
                    return null;
                }
                return { avatar: candidate.avatar, autoImportedCharacter: false, deletedUnavailable: false };
            }
        }

        if (!canDownloadFromChub) {
            if (allowMissingDeleted) {
                return { avatar: null, autoImportedCharacter: false, deletedUnavailable: true };
            }
            throw new Error(t`Character "${targetChar.characterName}" is no longer available on Chub.ai and no matching local character was found.`);
        }

        const importUrl = buildChubCharacterImportUrl(targetChar.characterFullPath);
        const charImportResult = await importFromExternalUrl(importUrl, { autoImportLorebook: true });
        if (!charImportResult?.ok || !charImportResult.avatarFileNames?.length) {
            throw new Error(t`Failed to import character "${targetChar.characterName}" from Chub.ai.`);
        }

        const importedAvatar = charImportResult.avatarFileNames[charImportResult.avatarFileNames.length - 1];
        if (!characters.find(c => c.avatar === importedAvatar)) {
            await getCharacters();
        }

        const resolvedChar = characters.find(c => c.avatar === importedAvatar);
        if (!resolvedChar) {
            throw new Error(t`Character "${targetChar.characterName}" was imported but could not be located in the character list.`);
        }

        return { avatar: resolvedChar.avatar, autoImportedCharacter: true, deletedUnavailable: false };
    };

    const resolveTargetCharacterForChat = async (exported) => {
        const resolved = await resolveChubCharacterEntry(exported, { allowMissingDeleted: false });
        if (!resolved) {
            return null;
        }
        const character = characters.find(c => c.avatar === resolved.avatar);
        if (!character) {
            throw new Error(t`Character "${exported.characterName}" could not be located in the character list.`);
        }
        return { character, autoImportedCharacter: resolved.autoImportedCharacter };
    };

    const resolveGroupCharactersForChat = async (exported) => {
        const chatChars = Array.isArray(exported.characters) && exported.characters.length > 0
            ? exported.characters
            : [{
                characterId: exported.characterId || '',
                characterFullPath: exported.characterFullPath || '',
                characterName: exported.characterName || 'Character',
                characterDeleted: Boolean(exported.characterDeleted),
                isPrimary: true,
            }];

        /** @type {string[]} */
        const memberAvatars = [];
        const memberAvatarSet = new Set();
        /** @type {Map<string, string>} */
        const resolvedAvatarByChubKey = new Map();
        const unresolvedDeletedChars = [];
        let autoImportedCount = 0;

        for (const chubChar of chatChars) {
            const idKey = chubChar.characterId ? `id:${String(chubChar.characterId).trim()}` : '';
            const pathKey = chubChar.characterFullPath ? `path:${String(chubChar.characterFullPath).trim().toLowerCase()}` : '';
            const nameKey = chubChar.characterName ? `name:${String(chubChar.characterName).trim().toLowerCase()}` : '';

            // Reuse earlier resolution if the same Chub character appears more than once
            const alreadyResolvedAvatar = (idKey && resolvedAvatarByChubKey.get(idKey))
                || (pathKey && resolvedAvatarByChubKey.get(pathKey))
                || null;

            let resolution;
            if (alreadyResolvedAvatar) {
                resolution = { avatar: alreadyResolvedAvatar, autoImportedCharacter: false, deletedUnavailable: false };
            } else {
                resolution = await resolveChubCharacterEntry(chubChar, { allowMissingDeleted: true });
                if (!resolution) {
                    return null;
                }
            }

            if (!resolution.avatar) {
                if (resolution.deletedUnavailable) {
                    unresolvedDeletedChars.push(chubChar);
                }
                continue;
            }

            if (resolution.autoImportedCharacter) {
                autoImportedCount++;
            }

            if (!memberAvatarSet.has(resolution.avatar)) {
                memberAvatarSet.add(resolution.avatar);
                memberAvatars.push(resolution.avatar);
            }

            if (idKey) {
                resolvedAvatarByChubKey.set(idKey, resolution.avatar);
            }
            if (pathKey) {
                resolvedAvatarByChubKey.set(pathKey, resolution.avatar);
            }
            if (nameKey && !resolvedAvatarByChubKey.has(nameKey)) {
                resolvedAvatarByChubKey.set(nameKey, resolution.avatar);
            }
            if (chubChar.isPrimary) {
                resolvedAvatarByChubKey.set('primary', resolution.avatar);
            }
        }

        if (memberAvatars.length === 0) {
            throw new Error(t`No characters from this Chub.ai group chat are available to import or exist locally.`);
        }

        if (memberAvatars.some(avatar => !characters.find(c => c.avatar === avatar))) {
            await getCharacters();
        }

        return {
            memberAvatars,
            resolvedAvatarByChubKey,
            autoImportedCount,
            unresolvedDeletedChars,
        };
    };

    const handleImportFavorite = async (provider, item, state) => {
        const key = item.importTarget || item.id;
        if (state.importingKeys.has(key) || !item.importTarget) {
            return;
        }

        if (characters.length === 0) {
            await getCharacters();
        }

        const localMatch = findLocalCharacterForFavorite(characters, provider, item, getImportedFavoritesMap());
        const isAlreadyImported = state.importedKeys.has(key)
            || localMatch.matchType === 'exact_id'
            || localMatch.matchType === 'exact_path';

        if (isAlreadyImported) {
            const existingName = localMatch.character?.name || item.name;
            const confirmed = await Popup.show.confirm(
                t`Already in Library`,
                t`"${existingName}" is already in your library. Do you want to import another copy?`,
            );
            if (!confirmed) {
                return;
            }
        } else if (localMatch.matchType === 'name_candidate') {
            const confirmed = await Popup.show.confirm(
                t`Character Already Exists`,
                t`A character named "${localMatch.character.name}" already exists in your library. Do you want to import "${item.name}" anyway?`,
            );
            if (!confirmed) {
                return;
            }
        }

        state.importingKeys.add(key);
        renderToolsDropdown();

        try {
            const importUrl = provider === 'chub'
                ? buildChubCharacterImportUrl(item.importTarget)
                : item.importTarget;
            const result = await importFromExternalUrl(importUrl, { autoImportLorebook: true });
            if (result?.ok) {
                state.importedKeys.add(key);
                const importedAvatar = result.avatarFileNames?.[0];
                if (importedAvatar) {
                    rememberImportedFavorite(provider, key, importedAvatar);
                }
                const importedChar = importedAvatar ? characters.find(c => c.avatar === importedAvatar) : null;
                const linkedWorld = importedChar?.data?.extensions?.world;
                if (linkedWorld) {
                    toastr.success(t`Imported "${item.name}" with lorebook "${linkedWorld}".`, t`Card Imported`);
                }
            }
        } catch (error) {
            console.error('Failed to import favorite card:', error);
            toastr.error(error?.message || t`Failed to import "${item.name}".`);
        } finally {
            state.importingKeys.delete(key);
            renderToolsDropdown();
        }
    };

    const handleImportGroupChat = async (provider, item, state, exported, key) => {
        const resolved = await resolveGroupCharactersForChat(exported);
        if (!resolved) {
            return;
        }

        const { memberAvatars, resolvedAvatarByChubKey, autoImportedCount, unresolvedDeletedChars } = resolved;
        const memberNames = memberAvatars
            .map(avatar => characters.find(c => c.avatar === avatar)?.name)
            .filter(Boolean);
        const rawGroupName = String(exported.title || item.title || memberNames.join(', ') || 'Chub Group').trim();
        const groupName = getUniqueName(rawGroupName, candidate => groups.some(g => g.name === candidate));
        const chatName = humanizedDateTime();

        const groupCreateModel = {
            name: groupName,
            members: memberAvatars,
            avatar_url: '',
            allow_self_responses: false,
            activation_strategy: group_activation_strategy.NATURAL,
            generation_mode: group_generation_mode.SWAP,
            disabled_members: [],
            fav: false,
            chat_id: chatName,
            chats: [chatName],
            auto_mode_delay: DEFAULT_AUTO_MODE_DELAY,
        };

        const createGroupResponse = await fetch('/api/groups/create', {
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify(groupCreateModel),
        });
        if (!createGroupResponse.ok) {
            throw new Error(t`Failed to create group "${groupName}" in SillyTavern.`);
        }
        const createdGroup = await createGroupResponse.json();

        const { chatHeader, groupMessages } = buildGroupChatPayloadFromChubExport(
            exported,
            characters,
            resolvedAvatarByChubKey,
            { userName: name1 || 'You' },
        );

        const saveChatRequest = await compressRequest({
            method: 'POST',
            headers: getRequestHeaders(),
            body: JSON.stringify({
                id: chatName,
                chat: [chatHeader, ...groupMessages],
                force: true,
            }),
        });
        const saveChatResponse = await fetch('/api/chats/group/save', saveChatRequest);
        if (!saveChatResponse.ok) {
            await fetch('/api/groups/delete', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({ id: createdGroup.id }),
            }).catch(() => {});
            throw new Error(t`Failed to save imported group chat into SillyTavern.`);
        }

        await getCharacters();
        state.importedKeys.add(key);

        if (unresolvedDeletedChars.length > 0) {
            const missingNames = unresolvedDeletedChars.map(c => c.characterName).filter(Boolean).join(', ');
            toastr.warning(
                t`Some deleted Chub characters could not be imported (${missingNames}), but their messages were preserved.`,
                t`Partial Group Import`,
            );
        }

        if (autoImportedCount > 0) {
            toastr.success(
                t`Imported group chat "${groupName}" with ${memberAvatars.length} character(s) (${autoImportedCount} newly imported).`,
                t`Group Chat Imported`,
            );
        } else {
            toastr.success(
                t`Imported group chat "${groupName}" with ${memberAvatars.length} existing character(s).`,
                t`Group Chat Imported`,
            );
        }
    };

    const handleImportChat = async (provider, item, state) => {
        const key = item.id;
        if (state.importingKeys.has(key)) {
            return;
        }

        state.importingKeys.add(key);
        renderToolsDropdown();

        try {
            const exported = await exportExternalAccountChat(provider, item.id, { userName: name1 || 'You' });
            const isGroupChat = Boolean(exported.isGroup || (Array.isArray(exported.characters) && exported.characters.length > 1));
            if (isGroupChat) {
                await handleImportGroupChat(provider, item, state, exported, key);
                return;
            }

            const resolved = await resolveTargetCharacterForChat(exported);
            if (!resolved) {
                return;
            }

            const { character: targetChar, autoImportedCharacter } = resolved;
            const jsonlFile = new File([exported.jsonl], `chub-chat-${exported.chatId}.jsonl`, {
                type: 'application/x-jsonlines',
            });

            const formData = new FormData();
            formData.set('file_type', 'jsonl');
            formData.set('avatar', jsonlFile);
            formData.set('avatar_url', targetChar.avatar);
            formData.set('character_name', targetChar.name);
            formData.set('user_name', name1 || 'You');

            const shouldRefreshActive = this_chid !== undefined && characters[this_chid]?.avatar === targetChar.avatar;
            const importedFiles = await importCharacterChat(formData, { refresh: shouldRefreshActive });
            if (!importedFiles.length) {
                throw new Error(t`Failed to save imported chat into SillyTavern.`);
            }

            state.importedKeys.add(key);
            const chatTitle = exported.title || item.title;
            if (autoImportedCharacter) {
                toastr.success(
                    t`Imported character "${targetChar.name}" and chat "${chatTitle}".`,
                    t`Chat Imported`,
                );
            } else {
                toastr.success(
                    t`Imported chat "${chatTitle}" into existing character "${targetChar.name}".`,
                    t`Chat Imported`,
                );
            }
        } catch (error) {
            console.error('Failed to import Chub chat:', error);
            toastr.error(error?.message || t`Failed to import chat "${item.title}".`);
        } finally {
            state.importingKeys.delete(key);
            renderToolsDropdown();
        }
    };

    const buildToolItemElement = (provider, kind, item, state) => {
        const isChat = kind === 'chats';
        const isGroupChat = Boolean(isChat && (item.isGroup || (Array.isArray(item.characters) && item.characters.length > 1)));
        const row = $('<div class="externalFavoriteItem flex-container alignItemsCenter"></div>');
        const thumbWrap = $('<div class="externalFavoriteThumbWrap"></div>');
        const fallbackIcon = isChat ? (isGroupChat ? 'fa-users' : 'fa-comments') : 'fa-user';

        if (item.imageUrl) {
            const img = $('<img class="externalFavoriteThumb" loading="lazy" alt="">');
            img.attr('src', getExternalThumbnailProxyUrl(provider, item.imageUrl));
            img.attr('alt', (isChat ? item.characterName : item.name) || '');
            img.on('error', () => {
                thumbWrap.empty().append($(`<i class="fa-fw fa-solid ${fallbackIcon} externalFavoriteThumbFallback"></i>`));
            });
            thumbWrap.append(img);
        } else {
            thumbWrap.append($(`<i class="fa-fw fa-solid ${fallbackIcon} externalFavoriteThumbFallback"></i>`));
        }

        const info = $('<div class="externalFavoriteInfo flex1 flex-container flexFlowColumn flexNoGap"></div>');
        const displayName = isChat ? (item.title || item.characterName) : (item.name || t`Unnamed Character`);
        const nameEl = $('<span class="externalFavoriteName"></span>').text(displayName);
        nameEl.attr('title', displayName);

        const metaEl = $('<div class="externalFavoriteMeta flex-container alignItemsCenter opacity75"></div>');
        const itemKey = isChat ? item.id : (item.importTarget || item.id);
        let favoriteInLibrary = false;

        if (isChat) {
            if (isGroupChat && Array.isArray(item.characters) && item.characters.length > 0) {
                const charNamesText = item.characters.map(c => c.characterName).filter(Boolean).join(', ');
                if (charNamesText) {
                    metaEl.append($('<span></span>').text(charNamesText));
                }
                metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`Group (${item.characters.length})`));
            } else if (item.characterName) {
                metaEl.append($('<span></span>').text(item.characterName));
            }
            if (item.messageCount != null) {
                metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`${item.messageCount} msgs`));
            }

            if (isGroupChat && Array.isArray(item.characters) && item.characters.length > 0) {
                let exactCount = 0;
                let unavailableCount = 0;
                for (const char of item.characters) {
                    const m = findLocalCharacterForChubChat(characters, char);
                    if (m.matchType === 'exact_id' || m.matchType === 'exact_path') {
                        exactCount++;
                    } else if (m.matchType === 'none' && char.characterDeleted) {
                        unavailableCount++;
                    }
                }
                const total = item.characters.length;
                if (exactCount === total) {
                    metaEl.append($('<span class="externalFavoriteBadge is-local"></span>').text(t`All in library`));
                } else if (unavailableCount > 0) {
                    metaEl.append($('<span class="externalFavoriteBadge is-unavailable"></span>').text(t`Some cards unavailable`));
                } else if (exactCount > 0) {
                    metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`${exactCount}/${total} in library`));
                } else {
                    metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`Will import ${total} cards`));
                }
            } else {
                const localMatch = findLocalCharacterForChubChat(characters, item);
                if (localMatch.matchType === 'exact_id' || localMatch.matchType === 'exact_path') {
                    metaEl.append($('<span class="externalFavoriteBadge is-local"></span>').text(t`Character in library`));
                } else if (localMatch.matchType === 'name_candidate') {
                    metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`Name match found`));
                } else if (item.characterDeleted) {
                    metaEl.append($('<span class="externalFavoriteBadge is-unavailable"></span>').text(t`Card unavailable`));
                } else {
                    metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`Will import card`));
                }
            }
        } else {
            if (item.creator) {
                metaEl.append($('<span></span>').text(`@${item.creator}`));
            }
            if (item.hasLorebook) {
                metaEl.append(
                    $('<span class="externalFavoriteBadge"></span>')
                        .append($('<i class="fa-fw fa-solid fa-book"></i>'))
                        .append($('<span></span>').text(` ${t`Lorebook`}`)),
                );
            }

            const favMatch = findLocalCharacterForFavorite(characters, provider, item, getImportedFavoritesMap());
            if (favMatch.matchType === 'exact_id' || favMatch.matchType === 'exact_path') {
                favoriteInLibrary = true;
                metaEl.append($('<span class="externalFavoriteBadge is-local"></span>').text(t`In library`));
            } else if (favMatch.matchType === 'name_candidate') {
                metaEl.append($('<span class="externalFavoriteBadge"></span>').text(t`Name match found`));
            }
        }

        info.append(nameEl, metaEl);

        const isImporting = state.importingKeys.has(itemKey);
        const isImported = state.importedKeys.has(itemKey) || favoriteInLibrary;

        const importBtn = $('<div class="menu_button menu_button_icon externalFavoriteImportBtn"></div>')
            .toggleClass('disabled', isImporting)
            .toggleClass('is-imported', isImported && !isImporting);

        const iconClass = isImporting
            ? 'fa-fw fa-solid fa-spinner fa-spin'
            : (isImported ? 'fa-fw fa-solid fa-check' : 'fa-fw fa-solid fa-download');
        const labelText = isImporting
            ? t`Importing…`
            : (isImported ? t`Imported` : t`Import`);

        importBtn.append($(`<i class="${iconClass}"></i>`));
        importBtn.append($('<span></span>').text(labelText));
        importBtn.on('click', async () => {
            if (isChat) {
                await handleImportChat(provider, item, state);
            } else {
                await handleImportFavorite(provider, item, state);
            }
        });

        row.append(thumbWrap, info, importBtn);
        return row;
    };

    const renderToolsDropdown = () => {
        if (toolsSection.length === 0) {
            return;
        }

        const dropdown = toolsSection.find('.externalFavoritesDropdown');
        const listEl = dropdown.find('.externalFavoritesList');
        const statusEl = dropdown.find('.externalFavoritesStatus');
        const footerEl = dropdown.find('.externalFavoritesFooter');
        const titleEl = dropdown.find('.externalFavoritesTitle');
        const filterInput = dropdown.find('.externalFavoritesFilter');

        toolsSection.find('.externalToolToggle').each(function () {
            const btnProvider = String($(this).data('tool-provider'));
            const btnKind = String($(this).data('tool-kind'));
            const isActive = Boolean(activeTool && activeTool.provider === btnProvider && activeTool.kind === btnKind);
            $(this).toggleClass('active', isActive);
        });

        if (!activeTool || !isProviderConnected(activeTool.provider)) {
            activeTool = null;
            dropdown.hide();
            listEl.empty();
            return;
        }

        const { provider, kind } = activeTool;
        const meta = PROVIDER_META[provider];
        const accountState = statusMap[provider];
        const state = getToolState(provider, kind);
        const isChat = kind === 'chats';
        const query = String(filterInput.val() || '').trim().toLowerCase();

        const titleBase = isChat ? t`${meta.name} Chats` : t`${meta.name} Favorites`;
        titleEl.text(accountState?.username ? `${titleBase} (@${accountState.username})` : titleBase);

        dropdown.show();
        listEl.empty();

        if (state.loading && state.items.length === 0) {
            statusEl.text(
                isChat ? t`Loading chats from ${meta.name}…` : t`Loading favorites from ${meta.name}…`,
            ).show();
            footerEl.hide();
            return;
        }

        if (state.error && state.items.length === 0) {
            statusEl.text(state.error).show();
            footerEl.hide();
            return;
        }

        const filteredItems = query
            ? state.items.filter(item => {
                const chatCharsText = Array.isArray(item.characters)
                    ? item.characters.map(c => c.characterName || '').join(' ')
                    : '';
                const haystack = isChat
                    ? `${item.title || ''} ${item.characterName || ''} ${chatCharsText}`
                    : `${item.name || ''} ${item.creator || ''}`;
                return haystack.toLowerCase().includes(query);
            })
            : state.items;

        if (filteredItems.length === 0) {
            statusEl.text(
                query
                    ? t`No items match "${query}".`
                    : (isChat
                        ? t`No chats found in your ${meta.name} account.`
                        : t`No favorite character cards found in your ${meta.name} account.`),
            ).show();
        } else {
            statusEl.hide();
            for (const item of filteredItems) {
                listEl.append(buildToolItemElement(provider, kind, item, state));
            }
        }

        const loadMoreBtn = footerEl.find('.externalFavoritesLoadMore');
        loadMoreBtn.toggleClass('disabled', state.loading);
        footerEl.toggle(state.hasMore);
    };

    const loadToolPage = async (provider, kind, { reset = false } = {}) => {
        if (!isProviderConnected(provider)) {
            return;
        }

        const state = getToolState(provider, kind);
        if (state.loading) {
            return;
        }

        state.loading = true;
        state.error = '';
        renderToolsDropdown();

        try {
            if (characters.length === 0) {
                await getCharacters();
            }

            if (kind === 'chats') {
                const response = await getExternalAccountChats(provider, {
                    cursor: reset ? null : state.cursor,
                    limit: 20,
                });
                const incoming = Array.isArray(response.items) ? response.items : [];
                if (reset) {
                    state.items = incoming;
                } else {
                    const seen = new Set(state.items.map(item => item.id));
                    for (const item of incoming) {
                        if (!seen.has(item.id)) {
                            seen.add(item.id);
                            state.items.push(item);
                        }
                    }
                }
                state.cursor = response.cursor ?? null;
                state.hasMore = Boolean(response.hasMore);
                state.loaded = true;
            } else {
                const nextPage = reset ? 1 : (state.page + 1);
                const response = await getExternalAccountFavorites(provider, { page: nextPage, limit: 24 });
                const incoming = Array.isArray(response.items) ? response.items : [];
                if (reset) {
                    state.items = incoming;
                } else {
                    const seen = new Set(state.items.map(item => item.importTarget || item.id));
                    for (const item of incoming) {
                        const key = item.importTarget || item.id;
                        if (!seen.has(key)) {
                            seen.add(key);
                            state.items.push(item);
                        }
                    }
                }
                state.page = response.page || nextPage;
                state.hasMore = Boolean(response.hasMore);
                state.total = response.total ?? null;
                state.loaded = true;
            }
        } catch (error) {
            if (error?.data?.expired && error?.data?.account) {
                statusMap[provider] = error.data.account;
                const card = section.find(`.externalAccountCard[data-provider="${provider}"]`);
                renderAccountCard(card, error.data.account);
                activeTool = null;
                clearProviderToolCache(provider);
                renderToolsSection();
                toastr.warning(error.message || t`Session expired. Please reconnect your account.`);
                return;
            }
            state.error = error?.message || t`Failed to load items.`;
            toastr.error(state.error);
        } finally {
            state.loading = false;
            renderToolsDropdown();
        }
    };

    const renderToolsSection = () => {
        if (toolsSection.length === 0) {
            return;
        }

        let anyConnected = false;
        for (const provider of Object.keys(PROVIDER_META)) {
            const connected = isProviderConnected(provider);
            const btns = toolsSection.find(`.externalToolToggle[data-tool-provider="${provider}"]`);
            const username = statusMap[provider]?.username;
            btns.find('.externalToolAccountUser').text(username ? `(@${username})` : '');
            btns.toggle(connected);
            if (connected) {
                anyConnected = true;
            } else if (activeTool?.provider === provider) {
                activeTool = null;
            }
        }

        toolsSection.toggle(anyConnected);
        renderToolsDropdown();
    };

    const refreshAllCards = async () => {
        try {
            statusMap = await getExternalAccountsStatus();
            for (const provider of Object.keys(PROVIDER_META)) {
                const card = section.find(`.externalAccountCard[data-provider="${provider}"]`);
                renderAccountCard(card, statusMap[provider]);
            }
            renderToolsSection();
        } catch (error) {
            console.error('Failed to load external account status:', error);
            toastr.error(t`Failed to load external account status.`);
        }
    };

    if (toolsSection.length > 0) {
        toolsSection.on('click', '.externalToolToggle', async function () {
            const provider = String($(this).data('tool-provider'));
            const kind = /** @type {'favorites' | 'chats'} */ (String($(this).data('tool-kind')));
            if (!isProviderConnected(provider)) {
                return;
            }

            if (activeTool && activeTool.provider === provider && activeTool.kind === kind) {
                activeTool = null;
                renderToolsDropdown();
                return;
            }

            activeTool = { provider, kind };
            toolsSection.find('.externalFavoritesFilter').val('');
            const state = getToolState(provider, kind);
            if (!state.loaded) {
                await loadToolPage(provider, kind, { reset: true });
            } else {
                renderToolsDropdown();
            }
        });

        toolsSection.on('input', '.externalFavoritesFilter', () => {
            renderToolsDropdown();
        });

        toolsSection.on('click', '[data-action="reload-favorites"]', async () => {
            if (!activeTool) {
                return;
            }
            await loadToolPage(activeTool.provider, activeTool.kind, { reset: true });
        });

        toolsSection.on('click', '.externalFavoritesLoadMore', async function () {
            if ($(this).hasClass('disabled') || !activeTool) {
                return;
            }
            await loadToolPage(activeTool.provider, activeTool.kind, { reset: false });
        });
    }

    const setCardBusy = (card, busy) => {
        card.find('[data-action]').toggleClass('disabled', busy);
    };

    section.on('click', '.externalAccountCard [data-action]', async function () {
        const button = $(this);
        if (button.hasClass('disabled')) {
            return;
        }

        const card = button.closest('.externalAccountCard');
        const provider = String(card.data('provider'));
        const action = String(button.data('action'));
        const meta = PROVIDER_META[provider];
        const currentState = statusMap[provider] || null;

        if (!meta) {
            return;
        }

        if (action === 'link') {
            const updated = await openLinkAccountModal(provider, currentState);
            if (updated) {
                statusMap[provider] = updated;
                clearProviderToolCache(provider);
                renderAccountCard(card, updated);
                renderToolsSection();
            }
            return;
        }

        if (action === 'verify') {
            setCardBusy(card, true);
            try {
                const result = await verifyExternalAccount(provider);
                statusMap[provider] = result.account;
                renderAccountCard(card, result.account);
                renderToolsSection();

                if (result.valid) {
                    toastr.success(t`${meta.name} session is active (@${result.account?.username || 'user'}).`);
                } else {
                    toastr.warning(result.error || t`${meta.name} session has expired.`);
                }
            } catch (error) {
                toastr.error(error?.message || t`Could not verify ${meta.name} session.`);
            } finally {
                setCardBusy(card, false);
            }
            return;
        }

        if (action === 'refresh') {
            if (currentState?.hasSavedCredentials) {
                setCardBusy(card, true);
                try {
                    const result = await refreshExternalAccount(provider);
                    statusMap[provider] = result.account;
                    clearProviderToolCache(provider);
                    renderAccountCard(card, result.account);
                    renderToolsSection();
                    await readSecretState();
                    toastr.success(t`${meta.name} token renewed successfully.`);
                } catch (error) {
                    toastr.error(error?.message || t`Failed to renew ${meta.name} token.`);
                    await refreshAllCards();
                } finally {
                    setCardBusy(card, false);
                }
                return;
            }

            const isTokenMode = currentState?.authMode === 'token';
            const bannerMessage = isTokenMode
                ? t`This account was linked with a direct token. Paste a fresh token or log in with credentials to renew.`
                : t`Credentials were not saved on the server. Enter your password to renew the token.`;

            const updated = await openLinkAccountModal(provider, currentState, {
                initialMode: isTokenMode ? 'token' : 'credentials',
                bannerMessage,
                isRenew: true,
            });
            if (updated) {
                statusMap[provider] = updated;
                clearProviderToolCache(provider);
                renderAccountCard(card, updated);
                renderToolsSection();
            }
            return;
        }

        if (action === 'unlink') {
            const confirmed = await Popup.show.confirm(
                t`Unlink ${meta.name}`,
                t`Are you sure you want to unlink your ${meta.name} account and remove its saved token and credentials?`,
            );
            if (!confirmed) {
                return;
            }

            setCardBusy(card, true);
            try {
                const result = await unlinkExternalAccount(provider);
                statusMap[provider] = result.account;
                clearProviderToolCache(provider);
                renderAccountCard(card, result.account);
                renderToolsSection();
                await readSecretState();
                toastr.info(t`${meta.name} account unlinked.`);
            } catch (error) {
                toastr.error(error?.message || t`Failed to unlink ${meta.name} account.`);
            } finally {
                setCardBusy(card, false);
            }
        }
    });

    await refreshAllCards();
}
