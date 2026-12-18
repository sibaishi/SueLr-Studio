import { Database, Gauge, Key, Stack, Target } from '@phosphor-icons/react';
import { normalizeProjectModels } from '@/domains/workflow/lib/projectModels';
import type { ApiConfig, ThemeMode } from '@/shared/types';
import { themeColors as T } from '@/ui/theme';
import type { SettingsModuleMeta } from '../shared';
import type { SettingsConfigStats } from './OverviewSection';

export function computeConfigStats(apiConfigs: ApiConfig[]): SettingsConfigStats {
  const enabled = apiConfigs.filter((c) => c.enabled !== false);
  const allModels = enabled.flatMap((c) => normalizeProjectModels(c.projectModels || []));
  return {
    total: enabled.length,
    totalModels: allModels.length,
    chat: allModels.filter((m) => m.type === 'chat' && m.enabled).length,
    image: allModels.filter((m) => m.type === 'image' && m.enabled).length,
    video: allModels.filter((m) => m.type === 'video' && m.enabled).length,
    audio: allModels.filter((m) => m.type === 'audio' && m.enabled).length,
    midjourney: allModels.filter((m) => m.type === 'midjourney' && m.enabled).length,
  };
}

export function buildSettingsModules({
  configCount,
  connectionLabel,
  projectModelCount,
  themeMode,
  logCount,
}: {
  configCount: number;
  connectionLabel: string;
  projectModelCount: number;
  themeMode: ThemeMode;
  logCount: number;
}): SettingsModuleMeta[] {
  return [
    {
      id: 'overview',
      label: '总览',
      desc: '设置健康度与常用入口',
      icon: Stack,
      accent: T.blue,
      stat: `${configCount} 项配置`,
    },
    {
      id: 'connection',
      label: '连接',
      desc: 'Provider、鉴权与接口地址',
      icon: Key,
      accent: T.purple,
      stat: connectionLabel,
    },
    {
      id: 'models',
      label: '模型',
      desc: '项目模型库与导入管理',
      icon: Database,
      accent: T.green,
      stat: `${projectModelCount} 项`,
    },
    {
      id: 'workspace',
      label: '工作室',
      desc: '主题与工作室基础偏好',
      icon: Target,
      accent: T.orange,
      stat: themeMode,
    },
    {
      id: 'diagnostics',
      label: '诊断',
      desc: '运行态可见性与快速检查',
      icon: Gauge,
      accent: T.red,
      stat: `${logCount} 条`,
    },
  ];
}
