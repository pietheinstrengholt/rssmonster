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
const replace = body => request(app).post('/api/smartfolders')
  .set('Authorization', `Bearer ${jwt.sign({ userId: owner.id }, getJwtSecret())}`).send(body);

describe('Smart Folder replacement', () => {
  beforeAll(async () => {
    const username = `folder-owner-${Date.now()}`;
    owner = await User.create({ username, password: 'test', feverCredentialHash: username });
  });

  afterAll(async () => {
    await SmartFolder.destroy({ where: { userId: owner.id } });
    await owner.destroy();
  });

  it('retains the original folders if insertion fails after deletion', async () => {
    const original = await SmartFolder.create({ userId: owner.id, name: 'Original', query: 'unread:true' });
    SmartFolder.addHook('beforeBulkCreate', 'failReplacement', () => { throw new Error('Insertion failed'); });
    try {
      await replace({ smartFolders: [{ name: 'New', query: 'saved:true' }] }).expect(500);
    } finally {
      SmartFolder.removeHook('beforeBulkCreate', 'failReplacement');
    }
    expect(await SmartFolder.findByPk(original.id)).toMatchObject({ name: 'Original' });
  });

  it('only clears the collection for an explicit empty array', async () => {
    await replace({ smartFolders: [{ name: 'Keep', query: 'unread:true' }] }).expect(201);
    await replace({}).expect(400);
    await replace({ smartFolders: 'invalid' }).expect(400);
    await replace({ smartFolders: [null] }).expect(400);
    const where = { userId: owner.id };
    expect(await SmartFolder.count({ where })).toBe(1);
    await replace({ smartFolders: [] }).expect(201);
    expect(await SmartFolder.count({ where })).toBe(0);
  });
});
