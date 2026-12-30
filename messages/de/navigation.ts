import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Start',
  history: 'Verlauf',
  progress: 'Fortschritt',
  controlLoop: 'Regelkreis',
  coach: 'Coach',
  chat: 'Chat',
  programs: 'Programme',
  catalog: 'Katalog',
  settings: 'Einstellungen',
  plan: 'Plan',
  track: 'Track',
  analysis: 'Analyse',
  phases: 'Phasen & Ziel',
  workout: 'Training',
  dailyCheckIn: 'Täglich & Check-in',
  overview: 'Übersicht',
  bodyAndStrength: 'Körper & Kraft',
  activity: 'Aktivität',
} satisfies MessageShape<typeof english>;
