import { isEmailEnabled } from '../services/email/configuration.js';
import { isPublicRegistrationEnabled } from '../services/serverSettings.js';
import jwt from "jsonwebtoken";
import { getJwtSecret } from '../config/auth.js';
import { isLocalAuthEnabled } from '../services/auth/configuration.js';
import { normalizeEmailAddress } from '../config/email.js';
import db from '../models/index.js';

const { User } = db;

const requireLocalAuth = async (_req, res, next) => {
  if (!(await isLocalAuthEnabled())) return res.status(403).json({ message: 'Local authentication is disabled.' });
  next();
};

const validateRegister = async (req, res, next) => {
  if (!await isPublicRegistrationEnabled()) {
    return res.status(403).json({ message: 'Public registration is disabled.' });
  }

  // username min length 3
  if (!req.body.username || req.body.username.length < 3) {
    return res.status(400).send({
      message: 'Please enter a username with min. 3 chars'
    });
  }
  // password min 6 chars
  if (!req.body.password || req.body.password.length < 6) {
    return res.status(400).send({
     message: 'Please enter a password with min. 6 chars'
    });
  }
  // password (repeat) does not match
  if (
    !req.body.password_repeat ||
    req.body.password != req.body.password_repeat
  ) {
    return res.status(400).send({
      message: 'Both passwords must match'
    });
  }
  if ((await isEmailEnabled()) && !req.body.email) {
    return res.status(400).send({
      message: 'Please enter an email address.'
    });
  }
  if (req.body.email) {
    try {
      req.body.email = normalizeEmailAddress(req.body.email);
    } catch {
      return res.status(400).send({ message: 'Please enter a valid email address.' });
    }
  }
  next();
};

const invalidSession = res => res.status(401).send({
  message: 'Your session is not valid!'
});

const isLoggedIn = async (req, res, next) => {
    if (!req.headers.authorization) {
        return invalidSession(res);
    }
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader.split(' ')[1];
      const decoded = jwt.verify(token, getJwtSecret());
      if (decoded?.purpose === 'email-enrollment') return invalidSession(res);
      // Preserve controller-owned missing-user validation for legacy signed tokens.
      if (!decoded?.userId) {
        req.userData = decoded;
        next();
        return;
      }
      const user = await User.findByPk(decoded.userId, {
        attributes: ['id', 'accountKey', 'passwordChangedAt']
      });
      if (!user || !decoded.accountKey || decoded.accountKey !== user.accountKey) return invalidSession(res);
      const currentPasswordVersion = user.passwordChangedAt?.getTime?.() || null;
      const sessionPasswordVersion = decoded.passwordChangedAt ?? null;
      if (currentPasswordVersion !== sessionPasswordVersion) return invalidSession(res);
      req.userData = decoded;
      next();
    } catch {
      return invalidSession(res);
    }
};

// A legacy tab can sign in again while still holding unscoped offline data.
const requireAccountKey = (req, res, next) => {
  if (!req.userData?.accountKey || req.body?.accountKey !== req.userData.accountKey) return invalidSession(res);
  next();
};

export default {
  requireAccountKey,
  requireLocalAuth,
  validateRegister,
  isLoggedIn
}
