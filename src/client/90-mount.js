/* ---------- 挂载 ---------- */
let stylesInjected = false;
function injectStyles() {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  try {
    const el = document.createElement('style');
    el.setAttribute('data-dsh-chatsync', '');
    el.textContent = STYLE;
    document.head.appendChild(el);
  } catch {
    /* ignore */
  }
}
function apply(ctx) {
  installLocale(ctx);
  if (typeof ctx.inject === 'function')
    ctx.inject(['pluginNavigation'], guarded => {
      pluginUpdateNavigation = guarded.pluginNavigation;
      for (const update of pluginUpdateListeners) update(pluginUpdateNavigation);
      guarded.effect(() => () => {
        if (pluginUpdateNavigation !== guarded.pluginNavigation) return;
        pluginUpdateNavigation = null;
        for (const update of pluginUpdateListeners) update(null);
      });
    });
  if (typeof ctx.inject === 'function')
    ctx.inject(['layout'], guarded => {
      repairNavigation = guarded.layout;
      guarded.effect(() => () => {
        if (repairNavigation === guarded.layout) repairNavigation = null;
      });
    });
  if (typeof ctx.inject === 'function')
    ctx.inject(['conversation'], guarded => {
      const restore = installSendProtection(guarded.conversation);
      guarded.effect(() => restore);
    });
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'dsh-sync-sidebar-preference',
        order: 90,
        locale: CHATSYNC_LOCALE_NS,
      },
      SidebarVisibilityProvider,
    ),
  );
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      { name: 'shell.overlay', id: 'dsh-sync-startup', order: 100, locale: CHATSYNC_LOCALE_NS },
      StartupSyncOverlay,
    ),
  );
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      { name: 'shell.overlay', id: 'dsh-sync-grouping', order: 110, locale: CHATSYNC_LOCALE_NS },
      GroupingRepairOverlay,
    ),
  );
  // The short-name packager rewrites the package identity in the shipped client.
  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: '@dpskk2/dsh-chatsync',
        locale: CHATSYNC_LOCALE_NS,
      },
      PluginPreferences,
    ),
  );
  injectStyles(); // 侧栏胶囊按钮等样式全局注入,不依赖设置分节挂载
  // Same native panel contract as dshmarket; opening it never starts an upload.
  ctx.slots.inject('sidebar.panellist', () => {
    const main = ctx.slots.register(
      { name: 'main', key: 'dsh-sync', id: 'dsh-sync-panel', locale: CHATSYNC_LOCALE_NS },
      SyncPanel,
    );
    const repair = ctx.slots.register(
      { name: 'main', key: 'dsh-sync-repair', id: 'dsh-sync-repair-panel', locale: CHATSYNC_LOCALE_NS },
      RepairPage,
    );
    const backups = ctx.slots.register(
      {
        name: 'main',
        key: 'dsh-sync-conflict-backups',
        id: 'dsh-sync-backups-panel',
        locale: CHATSYNC_LOCALE_NS,
      },
      SyncBackupPage,
    );
    const management = [
      ['storage', StoragePage],
      ['connection', ConnectionPage],
      ['conflict', SessionConflictPage],
    ].map(([key, component]) =>
      ctx.slots.register(
        { name: 'main', key: 'dsh-sync-' + key, id: 'dsh-sync-' + key + '-panel', locale: CHATSYNC_LOCALE_NS },
        component,
      ),
    );
    let removeEntry = null;
    const show = visible => {
      if (visible && !removeEntry)
        removeEntry = ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: 'dsh-sync',
            order: 450,
            label: translate('nav.sync'),
            locale: CHATSYNC_LOCALE_NS,
          },
          SidebarSyncIcon,
        );
      else if (!visible && removeEntry) {
        removeEntry();
        removeEntry = null;
      }
    };
    sidebarBinding = show;
    if (pluginPreferences.config) show(pluginPreferences.config.showSidebarSync !== false);
    return () => {
      if (sidebarBinding === show) sidebarBinding = null;
      removeEntry?.();
      main?.();
      repair?.();
      backups?.();
      management.forEach(remove => remove?.());
    };
  });
  // 设置面板分节:同步状态卡(只读状态 + 上次结果(含错误) + 立即同步)
  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'dsh-sync-manage',
        order: 400,
        label: translate('nav.sync'),
        locale: CHATSYNC_LOCALE_NS,
      },
      Section,
    ),
  );
}

module.exports = {
  name: 'dsh-chatsync',
  inject: ['slots'],
  apply,
};
