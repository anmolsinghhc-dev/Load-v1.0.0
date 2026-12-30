import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Accueil',
  history: 'Historique',
  progress: 'Progrès',
  controlLoop: 'Boucle',
  coach: 'Coach',
  chat: 'Chat',
  programs: 'Programmes',
  catalog: 'Catalogue',
  settings: 'Réglages',
  plan: 'Plan',
  track: 'Suivi',
  analysis: 'Analyse',
  phases: 'Phases et objectif',
  workout: 'Séance',
  dailyCheckIn: 'Quotidien & check-in',
  overview: 'Vue d’ensemble',
  bodyAndStrength: 'Corps et force',
  activity: 'Activité',
} satisfies MessageShape<typeof english>;
