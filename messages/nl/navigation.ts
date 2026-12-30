import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Home',
  history: 'Geschiedenis',
  progress: 'Voortgang',
  controlLoop: 'Regelgroep',
  coach: 'Coach',
  chat: 'Chat',
  programs: "Programma's",
  catalog: 'Catalogus',
  settings: 'Instellingen',
  plan: 'Plan',
  track: 'Track',
  analysis: 'Analyse',
  phases: 'Fasen & doel',
  workout: 'Training',
  dailyCheckIn: 'Dagelijks & check-in',
  overview: 'Overzicht',
  bodyAndStrength: 'Lichaam & kracht',
  activity: 'Activiteit',
} satisfies MessageShape<typeof english>;
