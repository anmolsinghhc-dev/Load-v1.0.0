import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Início',
  history: 'Histórico',
  progress: 'Progresso',
  controlLoop: 'Controle',
  coach: 'Coach',
  chat: 'Chat',
  programs: 'Programas',
  catalog: 'Catálogo',
  settings: 'Configurações',
  plan: 'Plano',
  track: 'Registro',
  analysis: 'Análise',
  phases: 'Fases e meta',
  workout: 'Treino',
  dailyCheckIn: 'Diário e check-in',
  overview: 'Visão geral',
  bodyAndStrength: 'Corpo e força',
  activity: 'Atividade',
} satisfies MessageShape<typeof english>;
