import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Главная',
  history: 'История',
  progress: 'Прогресс',
  controlLoop: 'Контур',
  coach: 'Тренер',
  chat: 'Чат',
  programs: 'Программы',
  catalog: 'Упражнения',
  settings: 'Настройки',
  plan: 'План',
  track: 'Трекинг',
  analysis: 'Анализ',
  phases: 'Фазы и цель',
  workout: 'Тренировка',
  dailyCheckIn: 'День и чек-ин',
  overview: 'Обзор',
  bodyAndStrength: 'Тело и сила',
  activity: 'Активность',
} satisfies MessageShape<typeof english>;
