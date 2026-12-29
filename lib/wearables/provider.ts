import type { WearableProvider } from '@/lib/prisma-client';
import type {
  ActivityPayloadInput,
  BiometricsPayloadInput,
} from '@/lib/schemas/control-loop';

// Provisioned interface for direct wearable provider adapters (PRD section 3.3).
// v3.0 runs in MUSE_ORCHESTRATED mode. Live HTTP clients, OAuth callback routes,
// and encrypted token storage are explicitly deferred until live credentials
// are available for end-to-end verification.

export interface WearableTokenPair {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[];
}

export interface WearableDailyRecord {
  date: string; // YYYY-MM-DD in User.timezone
  biometrics?: BiometricsPayloadInput;
  activity?: ActivityPayloadInput;
}

export interface WearableDailyWindow {
  userId: string;
  timezone: string;
  startDate: string; // YYYY-MM-DD inclusive
  endDate: string; // YYYY-MM-DD inclusive
  records: WearableDailyRecord[];
}

export interface WearableProviderAdapter {
  readonly provider: WearableProvider;
  getAuthorizationUrl(params: { state: string; scopes: string[]; redirectUri: string }): string;
  exchangeCodeForTokens(params: { code: string; redirectUri: string }): Promise<WearableTokenPair>;
  refreshAccessToken(params: { refreshToken: string }): Promise<WearableTokenPair>;
  fetchDailyWindow(params: {
    accessToken: string;
    userId: string;
    timezone: string;
    startDate: string;
    endDate: string;
  }): Promise<WearableDailyWindow>;
}
