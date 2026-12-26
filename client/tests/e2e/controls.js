export const row = (page, i) => page.locator('[data-index="' + i + '"]');
export const select = (page, name) => page.locator('.sidebar-scroll').getByText(name, { exact: true }).first().click();
export async function action(page, name, i = 0) {
  await page.keyboard.press('Escape');
  await row(page, i).getByRole('button', { name: 'Article actions' }).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}

export const button = (page, name) => page.getByRole('button', { name, exact: true });

export async function settings(page, name) {
  await button(page, 'Open settings').click();
  await button(page.getByLabel('Settings navigation'), name).click();
}

export async function search(page, query) {
  const input = page.getByLabel('Search articles', { exact: true });
  await input.fill(query);
  await input.press('Enter');
}
