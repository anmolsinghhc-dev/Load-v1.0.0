import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Inicio',
  history: 'Historial',
  progress: 'Progreso',
  controlLoop: 'Control',
  coach: 'Coach',
  chat: 'Chat',
  programs: 'Programas',
  catalog: 'Catálogo',
  settings: 'Ajustes',
  plan: 'Plan',
  track: 'Registro',
  analysis: 'Análisis',
  phases: 'Fases y objetivo',
  workout: 'Entreno',
  dailyCheckIn: 'Diario y check-in',
  overview: 'Resumen',
  bodyAndStrength: 'Cuerpo y fuerza',
  activity: 'Actividad',
} satisfies MessageShape<typeof english>;
