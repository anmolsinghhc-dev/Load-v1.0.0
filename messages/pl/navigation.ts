import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Start',
  history: 'Historia',
  progress: 'Postępy',
  controlLoop: 'Kontrola',
  coach: 'Trener',
  chat: 'Czat',
  programs: 'Programy',
  catalog: 'Katalog',
  settings: 'Ustawienia',
  plan: 'Plan',
  track: 'Śledzenie',
  analysis: 'Analiza',
  phases: 'Fazy i cel',
  workout: 'Trening',
  dailyCheckIn: 'Dzienny i check-in',
  overview: 'Przegląd',
  bodyAndStrength: 'Ciało i siła',
  activity: 'Aktywność',
} satisfies MessageShape<typeof english>;
