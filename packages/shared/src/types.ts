import type { UserRole } from './enums';

export interface SessionUser {
  id: string;
  email: string;
  fullName: string;
}

export interface SessionOrganization {
  id: string;
  name: string;
  reportingCurrency: string;
  role: UserRole;
}

export interface MeResponse {
  user: SessionUser;
  organization: SessionOrganization;
}

export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown };
}
