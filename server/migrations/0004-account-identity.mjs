// Numeric IDs can recur on a fresh installation at the same origin.
export const sql = `
ALTER TABLE users ADD COLUMN "accountKey" uuid NOT NULL DEFAULT gen_random_uuid();
`;
