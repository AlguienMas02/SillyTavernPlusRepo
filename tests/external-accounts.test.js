import { beforeAll, afterAll, describe, test, expect } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

let externalAccounts;
let contentManager;
let secretsModule;
let chatsModule;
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
    chatsModule = await import('../src/endpoints/chats.js');

    userDirectories = {
        root: tempDir,
        worlds: path.join(tempDir, 'worlds'),
        characters: path.join(tempDir, 'characters'),
        chats: path.join(tempDir, 'chats'),
    };
    fs.mkdirSync(userDirectories.worlds, { recursive: true });
    fs.mkdirSync(userDirectories.characters, { recursive: true });
    fs.mkdirSync(userDirectories.chats, { recursive: true });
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

    test('annotateBotBooruCardBuffer embeds botbooru metadata while preserving card fields', async () => {
        const cardParser = await import('../src/character-card-parser.js');
        const basePng = fs.readFileSync(path.resolve('public/img/ai4.png'));
        const originalCard = {
            spec: 'chara_card_v2',
            spec_version: '2.0',
            data: {
                name: 'Selene',
                description: 'Space explorer',
                extensions: { custom_flag: true },
            },
        };
        const pngWithCard = cardParser.write(basePng, JSON.stringify(originalCard));
        const annotated = contentManager.annotateBotBooruCardBuffer(pngWithCard, '36668');
        const parsed = JSON.parse(cardParser.read(annotated));

        expect(parsed.data.name).toBe('Selene');
        expect(parsed.data.extensions.custom_flag).toBe(true);
        expect(parsed.data.extensions.botbooru).toEqual({
            id: '36668',
            url: 'https://botbooru.com/character/36668',
        });

        // Non-PNG/invalid buffer should fall back cleanly without throwing
        const invalid = Buffer.from('not-a-png');
        expect(contentManager.annotateBotBooruCardBuffer(invalid, '1')).toEqual(invalid);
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

            // BotBooru connected: chats route should return 400 UNSUPPORTED_PROVIDER
            manager.writeSecret(secretsModule.SECRET_KEYS.BOTBOORU_TOKEN, 'bb-tok', 'bbuser');
            fs.writeFileSync(
                path.join(isolatedDir, externalAccounts.EXTERNAL_ACCOUNTS_FILE),
                JSON.stringify({
                    chub: { linked: true, status: 'expired', username: 'user1' },
                    botbooru: { linked: true, status: 'connected', username: 'bbuser' },
                }),
                'utf-8',
            );

            const bbChatsRes = await fetch(`http://127.0.0.1:${port}/api/accounts/external/botbooru/chats`);
            expect(bbChatsRes.status).toBe(400);
            const bbChatsBody = await bbChatsRes.json();
            expect(bbChatsBody.code).toBe('UNSUPPORTED_PROVIDER');
        } finally {
            await new Promise(resolve => server.close(resolve));
            fs.rmSync(isolatedDir, { recursive: true, force: true });
        }
    });
});

describe('Chub chat normalization and JSONL conversion', () => {
    test('normalizes Chub chat list items including active and deleted character flags', () => {
        const active = externalAccounts.normalizeChubChatItem({
            id: 501,
            name: 'Tavern Night',
            character_id: 77,
            chat_count: 14,
            updated_at: '2026-12-01T10:00:00Z',
            characters: {
                '77': {
                    id: 77,
                    name: 'Lyra',
                    full_path: 'author/lyra',
                    avatar_url: 'https://avatars.charhub.io/avatars/author/lyra/avatar.webp',
                },
            },
        });

        expect(active).toEqual({
            id: '501',
            provider: 'chub',
            title: 'Tavern Night',
            characterId: '77',
            characterFullPath: 'author/lyra',
            characterName: 'Lyra',
            imageUrl: 'https://avatars.charhub.io/avatars/author/lyra/avatar.webp',
            messageCount: 14,
            updatedAt: '2026-12-01T10:00:00Z',
            summary: '',
            characterDeleted: false,
            isGroup: false,
            characters: [
                {
                    characterId: '77',
                    characterFullPath: 'author/lyra',
                    characterName: 'Lyra',
                    imageUrl: 'https://avatars.charhub.io/avatars/author/lyra/avatar.webp',
                    characterDeleted: false,
                    isPrimary: true,
                },
            ],
        });

        const groupItem = externalAccounts.normalizeChubChatItem({
            id: 503,
            name: 'Party Quest',
            character_id: 77,
            chat_count: 25,
            characters: {
                '77': { id: 77, name: 'Lyra', full_path: 'author/lyra', avatar_url: 'https://avatars.charhub.io/avatars/author/lyra/avatar.webp' },
                '78': { id: 78, name: 'Kael', full_path: 'author/kael', avatar_url: 'https://avatars.charhub.io/avatars/author/kael/avatar.webp' },
            },
            removed_characters: {
                '88': { id: 88, name: 'Ghost' },
            },
        });

        expect(groupItem.isGroup).toBe(true);
        expect(groupItem.characters).toHaveLength(3);
        expect(groupItem.characters.map(c => c.characterName)).toEqual(['Lyra', 'Kael', 'Ghost']);
        expect(groupItem.characters[0].isPrimary).toBe(true);
        expect(groupItem.characters[2].characterDeleted).toBe(true);

        const deleted = externalAccounts.normalizeChubChatItem({
            id: 502,
            character_id: 88,
            removed_characters: {
                '88': { id: 88, name: 'Ghost' },
            },
        });

        expect(deleted.characterDeleted).toBe(true);
        expect(deleted.characterName).toBe('Ghost');
        expect(deleted.title).toBe('Ghost');
    });

    test('converts Chub v2 chat payload to SillyTavern JSONL preserving swipes and metadata', () => {
        const converted = externalAccounts.buildSillyTavernJsonlFromChubChat({
            chat: {
                id: 900,
                name: 'Adventure',
                character_id: 77,
                created_at: '2026-12-01T00:00:00Z',
                characters: {
                    '77': { id: 77, name: 'Lyra', full_path: 'author/lyra' },
                },
            },
            chatMessages: {
                '1': { id: 1, parent_id: null, is_bot: true, is_main: true, speaker_id: 77, message: 'Hello!', created_at: '2026-12-01T00:01:00Z' },
                '2': { id: 2, parent_id: 1, is_bot: false, is_main: true, speaker_id: -1, message: 'Hi Lyra', created_at: '2026-12-01T00:02:00Z' },
                '3': { id: 3, parent_id: 2, is_bot: true, is_main: false, speaker_id: 77, message: 'Draft reply', created_at: '2026-12-01T00:03:00Z' },
                '4': { id: 4, parent_id: 2, is_bot: true, is_main: true, speaker_id: 77, message: 'Final reply', created_at: '2026-12-01T00:04:00Z' },
            },
        }, { userName: 'Traveler' });

        expect(converted.characterId).toBe('77');
        expect(converted.characterFullPath).toBe('author/lyra');
        expect(converted.messageCount).toBe(3);

        const lines = converted.jsonl.split('\n').map(line => JSON.parse(line));
        expect(lines).toHaveLength(4);
        expect(lines[0]).toEqual({
            user_name: 'Traveler',
            character_name: 'Lyra',
            create_date: '2026-12-01T00:00:00Z',
            chat_metadata: {
                chub_chat_id: '900',
                chub_character_id: '77',
                chub_full_path: 'author/lyra',
            },
        });
        expect(lines[2].is_user).toBe(true);
        expect(lines[2].name).toBe('Traveler');
        expect(lines[3].mes).toBe('Final reply');
        expect(lines[3].swipes).toEqual(['Draft reply', 'Final reply']);
        expect(lines[3].swipe_id).toBe(1);
    });

    test('converts multi-character Chub group chat preserving all characters and per-message speaker attribution', () => {
        const converted = externalAccounts.buildSillyTavernJsonlFromChubChat({
            chat: {
                id: 901,
                name: 'Council Meeting',
                character_id: 77,
                created_at: '2026-12-01T00:00:00Z',
                characters: {
                    '77': { id: 77, name: 'Lyra', full_path: 'author/lyra' },
                    '78': { id: 78, name: 'Kael', full_path: 'author/kael' },
                    '79': { id: 79, name: 'Silent', full_path: 'author/silent' },
                },
            },
            chatMessages: {
                '1': { id: 1, parent_id: null, is_bot: true, is_main: true, speaker_id: 77, message: 'Welcome.', created_at: '2026-12-01T00:01:00Z' },
                '2': { id: 2, parent_id: 1, is_bot: false, is_main: true, speaker_id: -1, message: 'Thanks!', created_at: '2026-12-01T00:02:00Z' },
                '3': { id: 3, parent_id: 2, is_bot: true, is_main: true, speaker_id: 78, message: 'Let us begin.', created_at: '2026-12-01T00:03:00Z' },
                '4': { id: 4, parent_id: 3, is_bot: true, is_main: true, speaker_id: 99, speaker_name: 'Mystery', message: 'Wait for me!', created_at: '2026-12-01T00:04:00Z' },
            },
        }, { userName: 'Traveler' });

        expect(converted.isGroup).toBe(true);
        expect(converted.characters.map(c => c.characterId)).toEqual(['77', '78', '79', '99']);
        expect(converted.messages).toHaveLength(4);
        expect(converted.messages[0].name).toBe('Lyra');
        expect(converted.messages[0].speakerCharacterId).toBe('77');
        expect(converted.messages[0].speakerFullPath).toBe('author/lyra');
        expect(converted.messages[1].is_user).toBe(true);
        expect(converted.messages[1].name).toBe('Traveler');
        expect(converted.messages[2].name).toBe('Kael');
        expect(converted.messages[2].speakerCharacterId).toBe('78');
        expect(converted.messages[2].speakerFullPath).toBe('author/kael');
        expect(converted.messages[3].name).toBe('Mystery');
        expect(converted.messages[3].speakerCharacterId).toBe('99');
        expect(converted.header.chat_metadata.chub_is_group).toBe(true);
        expect(converted.header.chat_metadata.chub_characters).toHaveLength(4);
    });

    test('extractChubChatCharacters handles array character collections, character_ids, and deduplication', () => {
        const extracted = externalAccounts.extractChubChatCharacters({
            id: 902,
            character_id: 20,
            characters: [
                { id: 10, name: 'Alpha', fullPath: 'u/alpha' },
                { id: 20, name: 'Beta', full_path: 'u/beta' },
            ],
            removed_characters: {
                '20': { id: 20, name: 'Beta Old' },
                '30': { id: 30, name: 'Gamma' },
            },
            character_ids: [10, 20, 40],
        }, [
            { id: 1, is_bot: true, is_main: true, speaker_id: 50, speaker_name: 'Delta' },
        ]);

        // Primary character (20) should be ordered first and remain active despite also appearing in removed_characters
        expect(extracted[0].characterId).toBe('20');
        expect(extracted[0].characterName).toBe('Beta');
        expect(extracted[0].characterDeleted).toBe(false);
        expect(extracted[0].isPrimary).toBe(true);

        expect(extracted.map(c => c.characterId)).toEqual(['20', '10', '30', '40', '50']);
        expect(extracted.find(c => c.characterId === '30').characterDeleted).toBe(true);
        expect(extracted.find(c => c.characterId === '50').characterName).toBe('Delta');
    });

    test('extractChubChatCharacters excludes user and persona entries so solo and group counts stay accurate', () => {
        const soloWithUserSlot = externalAccounts.normalizeChubChatItem({
            id: 601,
            name: 'Solo Chat',
            character_id: 77,
            characters: {
                '-1': { id: -1, name: 'You' },
                '0': { id: 0, name: 'System' },
                '77': { id: 77, name: 'Lyra', full_path: 'author/lyra' },
            },
        });
        expect(soloWithUserSlot.isGroup).toBe(false);
        expect(soloWithUserSlot.characters).toHaveLength(1);
        expect(soloWithUserSlot.characters[0].characterId).toBe('77');

        const groupWithPersona = externalAccounts.normalizeChubChatItem({
            id: 602,
            name: 'Trio Chat',
            character_id: 77,
            persona_id: 999,
            characters: {
                '-1': { id: -1, name: 'You' },
                '999': { id: 999, name: 'My Persona', full_path: 'personas/user/my-persona' },
                '888': { id: 888, name: 'Alt Persona', is_persona: true },
                '77': { id: 77, name: 'Lyra', full_path: 'author/lyra' },
                '78': { id: 78, name: 'Kael', full_path: 'author/kael' },
                '79': { id: 79, name: 'Aria', full_path: 'author/aria' },
            },
        });
        expect(groupWithPersona.isGroup).toBe(true);
        expect(groupWithPersona.characters.map(c => c.characterId)).toEqual(['77', '78', '79']);

        const soloWithUserSpeakerOnly = externalAccounts.buildSillyTavernJsonlFromChubChat({
            chat: {
                id: 603,
                character_id: 77,
                characters: {
                    '77': { id: 77, name: 'Lyra', full_path: 'author/lyra' },
                    '555': { id: 555, name: 'Traveler' },
                },
            },
            chatMessages: {
                '1': { id: 1, parent_id: null, is_bot: true, is_main: true, speaker_id: 77, message: 'Hi!' },
                '2': { id: 2, parent_id: 1, is_bot: false, is_main: true, speaker_id: 555, message: 'Hey!' },
            },
        }, { userName: 'Traveler' });
        expect(soloWithUserSpeakerOnly.isGroup).toBe(false);
        expect(soloWithUserSpeakerOnly.characters.map(c => c.characterId)).toEqual(['77']);
    });

    test('enrichChubChatObject resolves character names/avatars and excludes persona IDs via v2/node lookups', async () => {
        const makeResp = (status, body) => ({
            ok: status >= 200 && status < 300,
            status,
            text: async () => JSON.stringify(body),
        });

        const mockFetch = async (url) => {
            if (url.includes('/api/characters/77777')) {
                return makeResp(200, {
                    node: {
                        id: 77777,
                        name: 'Pomni',
                        fullPath: 'author/pomni',
                        avatar_url: 'https://avatars.charhub.io/avatars/author/pomni/avatar.webp',
                        projectSpace: 'characters',
                    },
                });
            }
            if (url.includes('/api/characters/88888')) {
                return makeResp(404, { error: 'Not found' });
            }
            if (url.includes('/api/characters/99999')) {
                return makeResp(200, {
                    node: {
                        id: 99999,
                        name: 'User Persona',
                        fullPath: 'personas/user/my-persona',
                        projectSpace: 'personas',
                    },
                });
            }
            if (url.includes('/api/core/chats/v2/1001')) {
                return makeResp(200, {
                    chat: {
                        id: 1001,
                        name: 'Pomni',
                        character_id: 77777,
                        config: { persona_id: 88888 },
                    },
                    chatMessages: {
                        '1': { id: 1, is_bot: true, is_main: true, speaker_id: 77777, message: 'Hello!' },
                    },
                });
            }
            return makeResp(404, {});
        };

        const rawSoloWith404Persona = {
            id: 1001,
            name: 'Pomni',
            character_id: 77777,
            character_ids: [77777, 88888],
            chat_count: 31,
        };
        const enriched1 = await externalAccounts.enrichChubChatObject(
            rawSoloWith404Persona,
            {},
            { allowV2Fallback: true, fetchFn: mockFetch },
        );
        const item1 = externalAccounts.normalizeChubChatItem(enriched1);
        expect(item1.isGroup).toBe(false);
        expect(item1.characterName).toBe('Pomni');
        expect(item1.characterFullPath).toBe('author/pomni');
        expect(item1.imageUrl).toBe('https://avatars.charhub.io/avatars/author/pomni/avatar.webp');
        expect(item1.characters).toHaveLength(1);

        const rawSoloWithPersonaNode = {
            id: 1002,
            name: 'Pomni 2',
            character_id: 77777,
            character_ids: [77777, 99999],
            chat_count: 5,
        };
        const enriched2 = await externalAccounts.enrichChubChatObject(
            rawSoloWithPersonaNode,
            {},
            { allowV2Fallback: true, fetchFn: mockFetch },
        );
        const item2 = externalAccounts.normalizeChubChatItem(enriched2);
        expect(item2.isGroup).toBe(false);
        expect(item2.characters).toHaveLength(1);
        expect(item2.characters[0].characterName).toBe('Pomni');

        // Also handle HTTP 500 on /api/characters/{id} and nameless entries in removed_characters
        const mockFetch500 = async (url) => {
            if (url.includes('/api/characters/77777')) {
                return makeResp(200, {
                    node: {
                        id: 77777,
                        name: 'Depraved Pomni',
                        fullPath: 'author/depraved-pomni',
                        avatar_url: 'https://avatars.charhub.io/avatars/author/depraved-pomni/avatar.webp',
                        projectSpace: 'characters',
                    },
                });
            }
            if (url.includes('/api/characters/88888')) {
                return makeResp(500, { error: 'Internal Server Error' });
            }
            if (url.includes('/api/core/chats/v2/1003')) {
                return makeResp(200, {
                    chat: {
                        id: 1003,
                        name: 'Pomni',
                        character_id: 77777,
                        removed_characters: { '88888': { id: 88888 } },
                    },
                    chatMessages: {
                        '1': { id: 1, is_bot: true, is_main: true, speaker_id: 77777, message: 'Hi' },
                    },
                });
            }
            return makeResp(404, {});
        };

        const enriched3 = await externalAccounts.enrichChubChatObject(
            {
                id: 1003,
                name: 'Pomni',
                character_id: 77777,
                character_ids: [77777, 88888],
                removed_characters: { '88888': { id: 88888 } },
                chat_count: 1,
            },
            {},
            { allowV2Fallback: true, fetchFn: mockFetch500 },
        );
        const item3 = externalAccounts.normalizeChubChatItem(enriched3);
        expect(item3.isGroup).toBe(false);
        expect(item3.characters).toHaveLength(1);
        expect(item3.characters[0].characterName).toBe('Depraved Pomni');
    });

    test('imports jsonl chat even when the character chat directory does not yet exist', async () => {
        const uploadsDir = path.join(tempDir, 'uploads');
        fs.mkdirSync(uploadsDir, { recursive: true });
        const uploadFile = path.join(uploadsDir, 'temp-chat.jsonl');
        fs.writeFileSync(uploadFile, [
            JSON.stringify({ user_name: 'Traveler', character_name: 'NewChar', chat_metadata: { chub_chat_id: '123' } }),
            JSON.stringify({ name: 'NewChar', is_user: false, mes: 'Hello there' }),
        ].join('\n'), 'utf-8');

        const app = express();
        app.use(express.json());
        app.use((req, _res, next) => {
            req.user = {
                profile: { handle: 'test' },
                directories: userDirectories,
            };
            req.file = {
                destination: uploadsDir,
                filename: 'temp-chat.jsonl',
            };
            req.body = {
                file_type: 'jsonl',
                avatar_url: 'NewChar.png',
                character_name: 'NewChar',
                user_name: 'Traveler',
            };
            next();
        });
        app.use('/api/chats', chatsModule.router);

        const server = await new Promise((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s));
        });

        try {
            const port = server.address().port;
            const res = await fetch(`http://127.0.0.1:${port}/api/chats/import`, { method: 'POST' });
            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.res).toBe(true);
            expect(body.fileNames).toHaveLength(1);

            const targetDir = path.join(userDirectories.chats, 'NewChar');
            expect(fs.existsSync(path.join(targetDir, body.fileNames[0]))).toBe(true);
        } finally {
            await new Promise(resolve => server.close(resolve));
        }
    });
});
