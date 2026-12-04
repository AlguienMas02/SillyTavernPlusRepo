import { getRequestHeaders } from '../script.js';
import { t } from './i18n.js';
import { POPUP_RESULT, POPUP_TYPE, Popup } from './popup.js';
import { readSecretState } from './secrets.js';
import { renderTemplateAsync } from './templates.js';
import { copyText } from './utils.js';

const EXTERNAL_ACCOUNTS_API = '/api/accounts/external';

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
    if (section.length === 0) {
        return;
    }

    /** @type {Record<string, any>} */
    let statusMap = {};

    const refreshAllCards = async () => {
        try {
            statusMap = await getExternalAccountsStatus();
            for (const provider of Object.keys(PROVIDER_META)) {
                const card = section.find(`.externalAccountCard[data-provider="${provider}"]`);
                renderAccountCard(card, statusMap[provider]);
            }
        } catch (error) {
            console.error('Failed to load external account status:', error);
            toastr.error(t`Failed to load external account status.`);
        }
    };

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
                renderAccountCard(card, updated);
            }
            return;
        }

        if (action === 'verify') {
            setCardBusy(card, true);
            try {
                const result = await verifyExternalAccount(provider);
                statusMap[provider] = result.account;
                renderAccountCard(card, result.account);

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
                    renderAccountCard(card, result.account);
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
                renderAccountCard(card, updated);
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
                renderAccountCard(card, result.account);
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
