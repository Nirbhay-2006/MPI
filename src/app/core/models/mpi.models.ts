export type UserRole = 'HR' | 'SENIOR_TEAM_LEAD' | 'REGULAR_SENIOR';

export interface AuthUser {
  userId: string;
  seniorId: string | null;
  name: string;
  email: string;
  role: UserRole;
  isActive: boolean;
}

export interface SeniorAccount {
  userId?: string;
  seniorId: string;
  name: string;
  email?: string;
  role?: UserRole;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface MPISheetRequest {
  fromEmail?: string;
  toEmail?: string;
  subject?: string;
  projectName?: string;
  employeeName?: string;
  seniorName?: string;
  seniorId?: string;
  date?: string;
  seniorReview?: string;
  seniorRating?: number | string | null;
  hrReview?: string;
  hrRating?: number | string | null;
  extraCurricularActivity?: string;
  employeeId?: string;
  points: string;
}

export interface SheetRecord {
  employeeName: string;
  monthYear: string;
  seniorId?: string;
  seniorName?: string;
  points: string;
  extraCurricularActivity?: string;
  teamLeadReview?: string;
  teamLeadRating?: number | null;
  hrReview?: string;
  hrRating?: number | null;
  status: 'Pending' | 'TL_Reviewed' | 'Reviewed';
  updatedAt?: string;
}

export interface RecordsDatabase {
  [employeeName: string]: {
    [monthYear: string]: SheetRecord;
  };
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  message: string;
  timestamp: Date;
}
