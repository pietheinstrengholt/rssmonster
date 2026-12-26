import { describe, expect, it } from 'vitest';
import db from '../../models/index.js';

const { SidebarSetting, User } = db;

describe('SidebarSetting', () => {
  it('persists defaults, enforces one record per user, and cascades user deletion', async () => {
    const user = await User.create({ username: `sidebar-${Date.now()}`, password: 'test-password' });
    const settings = await SidebarSetting.create({ userId: user.id });

    expect(await settings.reload()).toMatchObject({
      markReadVisibleOnly: false,
      showFeedFavicons: true,
      showTotalCount: true,
      declutterCounts: true,
      hideZeroCountItems: false,
      automaticallyHideInactiveFeeds: false,
      inactiveFeedDays: 30,
      sortByCurrentSelection: false,
      sortOrder: 'manual',
      sectionOrder: null
    });
    expect(await user.getSidebarSetting()).toMatchObject({ id: settings.id });
    expect(await settings.getUser()).toMatchObject({ id: user.id });
    await expect(SidebarSetting.create({ userId: user.id })).rejects.toMatchObject({
      name: 'SequelizeUniqueConstraintError'
    });
    await user.destroy();
    expect(await SidebarSetting.findByPk(settings.id)).toBeNull();
  });
});
