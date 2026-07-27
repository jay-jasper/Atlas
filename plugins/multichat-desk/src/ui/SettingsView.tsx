import React from "react";
import { Form, Stack, Text } from "@atlas/api";
import { PROVIDERS } from "../providers/catalog.js";
import type { ProviderId } from "../providers/schema.js";
import {
  repairPreferences,
  type PreferencesV1,
} from "../state/preferences.js";

interface SettingsViewProps {
  readonly preferences: PreferencesV1;
  readonly onChange: (preferences: PreferencesV1) => void;
}

const LAYOUT_OPTIONS = [1, 2, 3, 4].map((count) => ({
  value: String(count),
  title: `${count} 个窗口`,
}));

export function SettingsView({
  preferences,
  onChange,
}: SettingsViewProps) {
  const selected = preferences.providerIds.slice(0, preferences.slotCount);

  function updateSlot(index: number, providerId: ProviderId): void {
    const next = [...selected];
    next[index] = providerId;
    onChange(repairPreferences({
      schemaVersion: 1,
      slotCount: preferences.slotCount,
      providerIds: next,
    }));
  }

  return (
    <Stack
      id="multichat-settings"
      spacing={14}
      style={{
        padding: 20,
        fill_width: true,
        fill_height: true,
        background: "surface",
        corner_radius: 18,
        border_color: "secondary",
        border_width: 1,
        shadow: "medium",
      }}
    >
      <Stack spacing={4} style={{ font_size: 22, font_weight: "semibold" }}>
        <Text id="settings-title" value="MultiChat 设置" />
      </Stack>
      <Stack style={{ foreground: "secondary" }}>
        <Text
          id="settings-description"
          value="选择同时显示的 AI 与排列数量。登录数据按服务隔离并保存在 Atlas 的持久化 WebView 配置中。"
        />
      </Stack>
      <Form.Dropdown
        id="settings-layout"
        title="窗口数量"
        value={String(preferences.slotCount)}
        options={LAYOUT_OPTIONS}
        onChange={(value) => onChange(repairPreferences({
          schemaVersion: 1,
          slotCount: Number(value),
          providerIds: selected,
        }))}
      />
      {selected.map((providerId, index) => (
        <Form.Dropdown
          key={`settings-provider-${index}`}
          id={`settings-provider-${index}`}
          title={`窗口 ${index + 1}`}
          value={providerId}
          options={PROVIDERS
            .filter(({ id }) => id === providerId || !selected.includes(id))
            .map(({ id, name }) => ({ value: id, title: name }))}
          onChange={(value) => updateSlot(index, value as ProviderId)}
        />
      ))}
      <Stack
        id="settings-shortcuts"
        spacing={6}
        style={{
          padding: 14,
          background: "surface-strong",
          corner_radius: 12,
          border_color: "secondary",
          border_width: 1,
        }}
      >
        <Text id="settings-shortcuts-title" value="快捷入口" />
        <Stack style={{ foreground: "secondary", font_size: 12 }}>
          <Text id="settings-shortcut-workspace" value="命令面板：打开 MultiChat 工作台" />
          <Text id="settings-shortcut-quick" value="全局快捷键：⌘⇧Space 打开 Quick" />
        </Stack>
      </Stack>
    </Stack>
  );
}
