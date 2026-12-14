import { app, Menu, MenuItemConstructorOptions } from "electron";
import type { TabManager } from "./tabManager";

export type UiCommand = "focus-url" | "toggle-panel" | "palette" | "panel-console" | "toggle-terminal" | "toggle-page-theme" | "settings";

/** Application menu: accelerators work even while the page view has focus. */
export function buildMenu(
  tabs: TabManager,
  ui: (command: UiCommand) => void,
): void {
  const active = (fn: (id: string) => unknown) => () => {
    const id = tabs.getActiveId();
    if (id) void Promise.resolve(fn(id)).catch(console.error);
  };

  const template: MenuItemConstructorOptions[] = [
    {
      label: app.name,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => ui("settings") },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        { label: "New Tab", accelerator: "CmdOrCtrl+T", click: () => void tabs.createTab("") },
        { label: "New Incognito Tab", accelerator: "CmdOrCtrl+Shift+N", click: () => void tabs.createTab("", { incognito: true }) },
        { label: "Close Tab", accelerator: "CmdOrCtrl+W", click: active((id) => tabs.close(id)) },
        { label: "Open Location…", accelerator: "CmdOrCtrl+L", click: () => ui("focus-url") },
      ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Reload", accelerator: "CmdOrCtrl+R", click: active((id) => tabs.reload(id)) },
        { label: "Stop Loading", accelerator: "CmdOrCtrl+.", click: active((id) => tabs.stop(id)) },
        { type: "separator" },
        { label: "Zoom In", accelerator: "CmdOrCtrl+=", click: active((id) => tabs.zoom(id, 1)) },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: active((id) => tabs.zoom(id, -1)) },
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: active((id) => tabs.zoom(id, 0)) },
        { type: "separator" },
        { label: "Developer Tools", accelerator: "Alt+CmdOrCtrl+I", click: active((id) => tabs.toggleDevTools(id)) },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "History",
      submenu: [
        { label: "Back", accelerator: "CmdOrCtrl+[", click: active((id) => tabs.goBack(id)) },
        { label: "Forward", accelerator: "CmdOrCtrl+]", click: active((id) => tabs.goForward(id)) },
      ],
    },
    {
      label: "Agent",
      submenu: [
        { label: "Toggle Agent Panel", accelerator: "CmdOrCtrl+Shift+A", click: () => ui("toggle-panel") },
        { label: "Console Inspector", accelerator: "CmdOrCtrl+Shift+C", click: () => ui("panel-console") },
        { label: "Toggle Terminal", accelerator: "Ctrl+`", click: () => ui("toggle-terminal") },
        { label: "Page Theme", accelerator: "CmdOrCtrl+Shift+M", click: () => ui("toggle-page-theme") },
        { label: "Command Palette", accelerator: "CmdOrCtrl+K", click: () => ui("palette") },
        { label: "Freeze Tab", accelerator: "CmdOrCtrl+Shift+F", click: active((id) => tabs.hibernate(id)) },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
