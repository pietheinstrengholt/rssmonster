// The full taxonomy and official sources remain optional seed operations.
export const sql = `
INSERT INTO island_taxonomy
  ("identity", "displayName", "categoryName", "description", "status", "createdAt", "updatedAt")
VALUES
  ('technology-and-computing-c-plus-plus', 'C++', 'Technology & Computing',
   'C++ as a computing technology, engineering practice, software field, or digital product category.',
   'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
`;
