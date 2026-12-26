import { getInferenceEnvironment } from '../inference/runtimeConfiguration.js';
import { getAuthConfiguration, serializeAuthUser } from './configuration.js';
import { getAvailableInferenceCapabilities } from '../inference/status.js';
import jwt from "jsonwebtoken";
import { getJwtSecret } from "../../config/auth.js";
import { isAssistantEnabled } from "../../config/intelligentFeatures.js";

const EMAIL_ENROLLMENT_EXPIRES_IN_SECONDS = 30 * 60;

// This function creates the standard JWT response shared by supported login flows.
export const createAuthenticatedSession = async (user, { rememberMe = false } = {}) => {
  const { jwtExpiresInSeconds, jwtRememberExpiresInSeconds } = await getAuthConfiguration();
  const expiresInSeconds = rememberMe === true ? jwtRememberExpiresInSeconds : jwtExpiresInSeconds;
  const token = jwt.sign(
    {
      username: user.username,
      userId: user.id,
      accountKey: user.accountKey,
      passwordChangedAt: user.passwordChangedAt?.getTime?.() || null,
      purpose: 'session'
    },
    getJwtSecret(),
    {
      expiresIn: expiresInSeconds
    }
  );

  await user.update({
    lastLogin: new Date()
  });

  return {
    message: 'Connected!',
    token,
    user: await serializeAuthUser(user),
    expiresInSeconds,
    agenticFeaturesEnabled: isAssistantEnabled(await getInferenceEnvironment()) && (await getAvailableInferenceCapabilities()).assistant
  };
};

export const createEmailEnrollmentResponse = user => ({
  message: 'A verified email address is required before signing in.',
  emailVerificationRequired: true,
  email: user.email,
  emailEnrollmentToken: jwt.sign({
    userId: user.id,
    accountKey: user.accountKey,
    passwordChangedAt: user.passwordChangedAt?.getTime?.() || null,
    purpose: 'email-enrollment'
  }, getJwtSecret(), { expiresIn: EMAIL_ENROLLMENT_EXPIRES_IN_SECONDS }),
  expiresInSeconds: EMAIL_ENROLLMENT_EXPIRES_IN_SECONDS
});
