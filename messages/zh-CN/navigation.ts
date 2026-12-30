import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: '首页',
  history: '训练历史',
  progress: '训练进度',
  controlLoop: '控制闭环',
  coach: 'AI 教练',
  chat: '对话',
  programs: '训练计划',
  catalog: '动作库',
  settings: '设置',
  plan: '计划',
  track: '记录',
  analysis: '分析',
  phases: '阶段与目标',
  workout: '训练',
  dailyCheckIn: '每日与打卡',
  overview: '总览',
  bodyAndStrength: '身体与力量',
  activity: '活动日志',
} satisfies MessageShape<typeof english>;
