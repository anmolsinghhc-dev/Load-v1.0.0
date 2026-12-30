import { navigation as english } from '../en/navigation';
import type { MessageShape } from '@/i18n/message-types';

export const navigation = {
  home: 'Ana sayfa',
  history: 'Geçmiş',
  progress: 'İlerleme',
  controlLoop: 'Kontrol',
  coach: 'Koç',
  chat: 'Sohbet',
  programs: 'Programlar',
  catalog: 'Katalog',
  settings: 'Ayarlar',
  plan: 'Plan',
  track: 'Takip',
  analysis: 'Analiz',
  phases: 'Aşamalar ve hedef',
  workout: 'Antrenman',
  dailyCheckIn: 'Günlük & check-in',
  overview: 'Genel bakış',
  bodyAndStrength: 'Vücut ve güç',
  activity: 'Etkinlik',
} satisfies MessageShape<typeof english>;
