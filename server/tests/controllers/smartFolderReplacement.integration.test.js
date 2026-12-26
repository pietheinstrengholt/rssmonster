import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import express from 'express';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import db from '../../models/index.js';
import { getJwtSecret } from '../../config/auth.js';
import smartFolderRoutes from '../../routes/smartFolder.js';

const { SmartFolder, User } = db;
const app = express();
app.use(express.json());
app.use('/api/smartfolders', smartFolderRoutes);
let owner;
const authorization = () => `Bearer ${jwt.sign({ userId: owner.id, accountKey: owner.accountKey }, getJwtSecret())}`;
const load = async () => (await request(app).get('/api/smartfolders?withCounts=false')
  .set('Authorization', authorization()).expect(200)).body;
const replace = async body => {
  const revision = 'revision' in body ? body.revision : (await load()).revision;
  return request(app).post('/api/smartfolders').set('Authorization', authorization()).send({ ...body, revision });
};

describe('Smart Folder replacement', () => {
  beforeAll(async () => {
    const username = `folder-owner-${Date.now()}`;
    owner = await User.create({ username, password: 'test', feverCredentialHash: username });
  });

  afterAll(async () => {
    await SmartFolder.destroy({ where: { userId: owner.id } });
    await owner.destroy();
  });

  it('reports the definition revision with counts, including scroll preference changes', async () => {
    const folder = await SmartFolder.create({ userId: owner.id, name: 'Revision', query: 'unread:true', markAsReadOnScroll: false });
    const counts = async () => (await request(app).get('/api/smartfolders/counts')
      .set('Authorization', authorization()).expect(200)).body;
    try {
      const first = await load();
      expect((await counts()).revision).toBe(first.revision);
      await folder.update({ markAsReadOnScroll: true });
      const second = await counts();
      expect(second.revision).not.toBe(first.revision);
      expect(second.revision).toBe((await load()).revision);
    } finally {
      await folder.destroy();
    }
  });

  it('retains the original folders if insertion fails after deletion', async () => {
    const original = await SmartFolder.create({ userId: owner.id, name: 'Original', query: 'unread:true' });
    SmartFolder.addHook('beforeBulkCreate', 'failReplacement', () => { throw new Error('Insertion failed'); });
    try {
      expect((await replace({ smartFolders: [{ name: 'New', query: 'saved:true' }] })).status).toBe(500);
    } finally {
      SmartFolder.removeHook('beforeBulkCreate', 'failReplacement');
    }
    expect(await SmartFolder.findByPk(original.id)).toMatchObject({ name: 'Original' });
  });

  it('serializes competing saves, preserves IDs and rejects stale deletions', async () => {
    expect((await replace({ smartFolders: [{ name: 'First', query: 'saved:true' }] })).status).toBe(201);
    const { revision, smartFolders } = await load();
    const [folder] = smartFolders;
    const responses = await Promise.all(['One', 'Two'].map(name =>
      replace({ revision, smartFolders: [{ ...folder, name }, { name: 'Added', query: 'saved:true' }] })));
    expect(responses.map(response => response.status).sort()).toEqual([201, 409]);
    const current = await load();
    expect(current.smartFolders).toHaveLength(2);
    expect(current.smartFolders.find(item => item.id === folder.id).name).toMatch(/^(One|Two)$/);
    expect((await replace({ revision, smartFolders: [] })).status).toBe(409);
    expect((await replace({ revision: null, smartFolders: [] })).status).toBe(409);
    expect((await replace({ smartFolders: [{ ...folder, id: 99999999 }] })).status).toBe(409);
    expect((await load()).revision).toBe(current.revision);
  });

  it('rejects an incomplete existing row instead of deleting it during another edit', async () => {
    const initial = [{ name: 'Keep', query: 'saved:true' }, { name: 'Rename', query: 'unread:true' }];
    expect((await replace({ smartFolders: initial })).status).toBe(201);
    const { revision, smartFolders: [keep, rename] } = await load();
    const response = await replace({ revision, smartFolders: [{ id: keep.id }, { ...rename, name: 'Edited' }] });
    expect(response.status).toBe(400);
    expect((await load()).revision).toBe(revision);
  });

  it('only clears the collection for an explicit empty array', async () => {
    expect((await replace({ smartFolders: [{ name: 'Keep', query: 'unread:true' }] })).status).toBe(201);
    expect((await replace({})).status).toBe(400);
    expect((await replace({ smartFolders: 'invalid' })).status).toBe(400);
    expect((await replace({ smartFolders: [null] })).status).toBe(400);
    const where = { userId: owner.id };
    expect(await SmartFolder.count({ where })).toBe(1);
    expect((await replace({ smartFolders: [] })).status).toBe(201);
    expect(await SmartFolder.count({ where })).toBe(0);
  });
});
