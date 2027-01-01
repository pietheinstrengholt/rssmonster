import bcrypt from 'bcryptjs';
import { Op } from 'sequelize';
import db from '../../models/index.js';
import { createFeverApiKey, createFeverCredentialHash } from '../../utils/apiCredentials.js';

const { User } = db;

// Only the local operator command calls this; public registration never claims admin.
export const createInitialAdministrator = async ({ username, password }) => {
  if (typeof username !== 'string' || username.length < 3 || username.length > 255 ||
      typeof password !== 'string' || password.length < 6) {
    throw new Error('Provide a username of 3–255 characters and a password of at least 6 characters.');
  }
  if (await User.findOne({ where: {
    [Op.or]: [{ role: 'admin' }, { bootstrapAdminClaim: true }]
  } })) {
    throw new Error('An administrator has already been created. Use account recovery instead.');
  }
  // The unique claim rejects concurrent setup commands. Never promote an existing username.
  return User.create({
    username,
    password: await bcrypt.hash(password, 10),
    feverCredentialHash: createFeverCredentialHash(createFeverApiKey(username, password)),
    role: 'admin',
    bootstrapAdminClaim: true
  }, { logging: false });
};
