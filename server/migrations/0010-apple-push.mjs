export const sql = `
CREATE TABLE apple_push_subscriptions (
  token varchar(512) PRIMARY KEY,
  "userId" integer NOT NULL REFERENCES users(id) ON UPDATE CASCADE ON DELETE CASCADE,
  installation uuid NOT NULL,
  sandbox boolean NOT NULL,
  alerts boolean NOT NULL,
  badge boolean NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX apple_push_owner_idx ON apple_push_subscriptions ("userId", installation);
`;
