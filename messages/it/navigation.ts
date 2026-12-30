import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Home',
  history: 'Storico',
  progress: 'Progressi',
  controlLoop: 'Controllo',
  coach: 'Coach',
  chat: 'Chat',
  programs: 'Programmi',
  catalog: 'Catalogo',
  settings: 'Impostazioni',
  plan: 'Piano',
  track: 'Traccia',
  analysis: 'Analisi',
  phases: 'Fasi e obiettivo',
  workout: 'Allenamento',
  dailyCheckIn: 'Giornaliero & check-in',
  overview: 'Panoramica',
  bodyAndStrength: 'Corpo e forza',
  activity: 'Attività',
} satisfies MessageShape<typeof english>;
