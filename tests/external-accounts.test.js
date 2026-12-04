import { beforeAll, afterAll, describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

let externalAccounts;
let contentManager;
let secretsModule;
let tempDir;
let userDirectories;

beforeAll(async () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ext-accounts-'));
    const configPath = path.join(tempDir, 'config.yaml');
    fs.writeFileSync(configPath, '{}\n', 'utf-8');

    const util = await import('../src/util.js');
    util.setConfigFilePath(configPath);

    externalAccounts = await import('../src/endpoints/external-accounts.js');
    contentManager = await import('../src/endpoints/content-manager.js');
    secretsModule = await import('../src/endpoints/secrets.js');

    userDirectories = {
        root: tempDir,
        worlds: path.join(tempDir, 'worlds'),
        characters: path.join(tempDir, 'characters'),
    };
    fs.mkdirSync(userDirectories.worlds, { recursive: true });
    fs.mkdirSync(userDirectories.characters, { recursive: true });
});

afterAll(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('normalizeChubFavoriteNode', () => {
    test('normalizes character favorite node with avatar and lorebook indicator', () => {
        const result = externalAccounts.normalizeChubFavoriteNode({
            id: 42,
            name: 'Aria',
            fullPath: 'creator1/aria-v2',
            projectSpace: 'characters',
            avatar_url: 'https://avatars.charhub.io/avatars/creator1/aria-v2/avatar.webp',
            max_res_url: 'https://avatars.charhub.io/avatars/creator1/aria-v2/chara_card_v2.png',
            related_lorebooks: [999],
            topics: ['fantasy', 'rpg'],
        });

        expect(result).toEqual({
            id: '42',
            provider: 'chub',
            name: 'Aria',
            creator: 'creator1',
            importTarget: 'creator1/aria-v2',
            imageUrl: 'https://avatars.charhub.io/avatars/creator1/aria-v2/avatar.webp',
            siteUrl: 'https://chub.ai/characters/creator1/aria-v2',
            hasLorebook: true,
            tags: ['fantasy', 'rpg'],
        });
    });

    test('filters out non-character nodes and invalid entries', () => {
        expect(externalAccounts.normalizeChubFavoriteNode(null)).toBeNull();
        expect(externalAccounts.normalizeChubFavoriteNode({ id: 1 })).toBeNull();
        expect(externalAccounts.normalizeChubFavoriteNode({
            id: 10,
            name: 'World Lore',
            fullPath: 'lorebooks/author/world-lore',
            projectSpace: 'lorebooks',
        })).toBeNull();
    });
});

describe('normalizeBotBooruFavoritePost', () => {
    test('normalizes character post preferring meta_name and building preview thumbnail URL', () => {
        const result = externalAccounts.normalizeBotBooruFavoritePost({
            id: 36668,
            character_name: 'Selene',
            meta_name: 'Selene (Alt)',
            uploader_name: 'author_x',
            filename: 'selene card.png',
            has_lorebook: true,
            tags: [{ name: 'scifi' }, 'oc'],
        });

        expect(result).toEqual({
            id: '36668',
            provider: 'botbooru',
            name: 'Selene (Alt)',
            creator: 'author_x',
            importTarget: 'https://botbooru.com/character/36668',
            imageUrl: 'https://botbooru.com/images/preview/640/selene%20card.png',
            siteUrl: 'https://botbooru.com/character/36668',
            hasLorebook: true,
            tags: ['scifi', 'oc'],
        });
    });

    test('excludes standalone lorebook favorites and invalid posts', () => {
        expect(externalAccounts.normalizeBotBooruFavoritePost(null)).toBeNull();
        expect(externalAccounts.normalizeBotBooruFavoritePost({ id: 12, kind: 'lorebook', name: 'Magic' })).toBeNull();
    });
});

describe('validateThumbnailUrlForProvider', () => {
    test('allows only HTTPS URLs on each provider allowlisted domains', () => {
        expect(
            externalAccounts.validateThumbnailUrlForProvider('chub', 'https://avatars.charhub.io/avatars/a/b/avatar.webp')?.hostname,
        ).toBe('avatars.charhub.io');
        expect(
            externalAccounts.validateThumbnailUrlForProvider('botbooru', 'https://botbooru.com/images/preview/640/x.png')?.hostname,
        ).toBe('botbooru.com');

        expect(externalAccounts.validateThumbnailUrlForProvider('chub', 'http://avatars.charhub.io/a.png')).toBeNull();
        expect(externalAccounts.validateThumbnailUrlForProvider('chub', 'https://127.0.0.1/secret.png')).toBeNull();
        expect(externalAccounts.validateThumbnailUrlForProvider('botbooru', 'https://avatars.charhub.io/a.png')).toBeNull();
    });
});

describe('parseBotBooruUrl', () => {
    test('extracts numeric character post ID from BotBooru URLs', () => {
        expect(contentManager.parseBotBooruUrl('https://botbooru.com/character/12345')).toBe('12345');
        expect(contentManager.parseBotBooruUrl('https://www.botbooru.com/character/12345-selene')).toBe('12345');
        expect(contentManager.parseBotBooruUrl('https://botbooru.com/download/png/987?v=1')).toBe('987');
        expect(contentManager.parseBotBooruUrl('https://botbooru.com/lorebook/12')).toBeNull();
        expect(contentManager.parseBotBooruUrl('https://example.com/character/12345')).toBeNull();
    });
});

describe('auth headers and router guards', () => {
    test('returns stored auth headers for Chub and BotBooru when secrets exist', () => {
        expect(externalAccounts.getChubAuthHeaders(userDirectories)).toEqual({});
        expect(externalAccounts.getBotBooruAuthHeaders(userDirectories)).toEqual({});

        const manager = new secretsModule.SecretManager(userDirectories);
        manager.writeSecret(secretsModule.SECRET_KEYS.CHUB_TOKEN, 'chub-tok', 'user1');
        manager.writeSecret(secretsModule.SECRET_KEYS.BOTBOORU_TOKEN, 'bb-jwt', 'user2');

        expect(externalAccounts.getChubAuthHeaders(userDirectories)).toEqual({
            'samwise': 'chub-tok',
            'CH-API-KEY': 'chub-tok',
        });
        expect(externalAccounts.getBotBooruAuthHeaders(userDirectories)).toEqual({
            'Authorization': 'Bearer bb-jwt',
        });
    });

    test('favorites route rejects unlinked or expired accounts and thumbnail route rejects disallowed URLs', async () => {
        const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'st-ext-router-'));
        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.user = { directories: { root: isolatedDir } };
            next();
        });
        app.use('/api/accounts/external', externalAccounts.router);

        const server = await new Promise((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });

        try {
            const port = server.address().port;
            const unlinkedRes = await fetch(`http://127.0.0.1:${port}/api/accounts/external/chub/favorites`);
            expect(unlinkedRes.status).toBe(400);
            const unlinkedBody = await unlinkedRes.json();
            expect(unlinkedBody.code).toBe('NOT_LINKED');

            // Create token + expired metadata state
            const manager = new secretsModule.SecretManager({ root: isolatedDir });
            manager.writeSecret(secretsModule.SECRET_KEYS.CHUB_TOKEN, 'expired-tok', 'user1');
            fs.writeFileSync(
                path.join(isolatedDir, externalAccounts.EXTERNAL_ACCOUNTS_FILE),
                JSON.stringify({ chub: { linked: true, status: 'expired', username: 'user1' } }),
                'utf-8',
            );

            const expiredRes = await fetch(`http://127.0.0.1:${port}/api/accounts/external/chub/favorites`);
            expect(expiredRes.status).toBe(401);
            const expiredBody = await expiredRes.json();
            expect(expiredBody.code).toBe('TOKEN_EXPIRED');

            const badThumbRes = await fetch(`http://127.0.0.1:${port}/api/accounts/external/botbooru/thumbnail?url=${encodeURIComponent('https://evil.example/a.png')}`);
            expect(badThumbRes.status).toBe(400);
        } finally {
            await new Promise(resolve => server.close(resolve));
            fs.rmSync(isolatedDir, { recursive: true, force: true });
        }
    });
});
