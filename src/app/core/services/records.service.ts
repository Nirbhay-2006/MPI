import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable, catchError, map, of, tap, throwError } from 'rxjs';
import { AuthUser, RecordsDatabase, SeniorAccount, SheetRecord } from '../models/mpi.models';

const STORAGE_KEY = 'mpi_records_cache';
const AUTH_TOKEN_KEY = 'mpi_auth_token';
const AUTH_USER_KEY = 'mpi_auth_user';

@Injectable({
  providedIn: 'root'
})
export class RecordsService {
  private readonly http = inject(HttpClient);

  // Reactive state
  readonly records = signal<RecordsDatabase>({});
  readonly activeSeniors = signal<SeniorAccount[]>([]);
  readonly allSeniors = signal<SeniorAccount[]>([]);
  readonly currentUser = signal<AuthUser | null>(null);
  readonly authToken = signal<string | null>(null);
  readonly isLoading = signal<boolean>(false);
  readonly lastError = signal<string | null>(null);

  constructor() {
    this.restoreSession();
    this.fetchActiveSeniors().subscribe();
    if (this.authToken()) {
      this.refreshRecords().subscribe();
    }
  }

  private restoreSession(): void {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    try {
      const token = window.sessionStorage.getItem(AUTH_TOKEN_KEY);
      const rawUser = window.sessionStorage.getItem(AUTH_USER_KEY);
      if (token && rawUser) {
        const parsedUser = JSON.parse(rawUser) as AuthUser;
        if (parsedUser && parsedUser.userId && parsedUser.role) {
          this.authToken.set(token);
          this.currentUser.set(parsedUser);
        }
      }
    } catch {
      this.clearSessionStorage();
    }
  }

  private clearSessionStorage(): void {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.removeItem(AUTH_TOKEN_KEY);
      window.sessionStorage.removeItem(AUTH_USER_KEY);
    }
  }

  private saveToLocalCache(data: RecordsDatabase): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      } catch (e) {
        console.warn('Failed to write to local records cache:', e);
      }
    }
  }

  private clearLocalCache(): void {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  }

  private hasBrowserOrigin(): boolean {
    return typeof window !== 'undefined' && !!window.location && !!window.location.origin && window.location.origin !== 'null';
  }

  private getEndpoints(query = ''): { apiUrl: string; fnUrl: string } {
    const suffix = query ? `?${query}` : '';
    const origin = window.location.origin;
    return {
      apiUrl: `${origin}/api/records${suffix}`,
      fnUrl: `${origin}/.netlify/functions/records${suffix}`
    };
  }

  private getAuthHeaders(): HttpHeaders {
    const token = this.authToken();
    return token ? new HttpHeaders({ Authorization: `Bearer ${token}` }) : new HttpHeaders();
  }

  private requestWithFallback<T>(
    method: 'GET' | 'POST',
    query: string,
    body?: unknown,
    withAuth = true
  ): Observable<T> {
    if (!this.hasBrowserOrigin()) {
      return throwError(() => new Error('No browser origin available.'));
    }
    const { apiUrl, fnUrl } = this.getEndpoints(query);
    const options = withAuth ? { headers: this.getAuthHeaders() } : {};

    const primary$ =
      method === 'GET'
        ? this.http.get<T>(apiUrl, options)
        : this.http.post<T>(apiUrl, body, options);

    return primary$.pipe(
      catchError((err) => {
        // Do not retry on explicit auth/validation/permission errors from backend
        if (err && err.status && [400, 401, 403, 404, 409].includes(err.status)) {
          return throwError(() => new Error(err?.error?.error || err.message || 'Request failed'));
        }
        const fallback$ =
          method === 'GET'
            ? this.http.get<T>(fnUrl, options)
            : this.http.post<T>(fnUrl, body, options);
        return fallback$.pipe(
          catchError((err2) =>
            throwError(() => new Error(err2?.error?.error || err2?.message || 'Network request failed'))
          )
        );
      })
    );
  }

  // --- Authentication ---
  login(email: string, password: string): Observable<{ success: boolean; user?: AuthUser; error?: string }> {
    if (!this.hasBrowserOrigin()) {
      return of({ success: false, error: 'Cannot log in without server connection.' });
    }
    return this.requestWithFallback<{ success: boolean; token: string; user: AuthUser }>(
      'POST',
      '',
      { action: 'login', email: email.trim(), password },
      false
    ).pipe(
      map((res) => {
        if (res && res.success && res.token && res.user) {
          this.authToken.set(res.token);
          this.currentUser.set(res.user);
          if (typeof window !== 'undefined' && window.sessionStorage) {
            window.sessionStorage.setItem(AUTH_TOKEN_KEY, res.token);
            window.sessionStorage.setItem(AUTH_USER_KEY, JSON.stringify(res.user));
          }
          return { success: true, user: res.user };
        }
        return { success: false, error: 'Invalid login response.' };
      }),
      catchError((err: Error) => of({ success: false, error: err.message || 'Invalid credentials.' }))
    );
  }

  logout(): void {
    this.authToken.set(null);
    this.currentUser.set(null);
    this.records.set({});
    this.allSeniors.set([]);
    this.clearSessionStorage();
    this.clearLocalCache();
  }

  // --- Seniors (Public dropdown & HR/STL management) ---
  fetchActiveSeniors(): Observable<SeniorAccount[]> {
    if (!this.hasBrowserOrigin()) {
      return of(this.activeSeniors());
    }
    return this.requestWithFallback<{ success: boolean; data: SeniorAccount[] }>('GET', 'action=active_seniors', undefined, false).pipe(
      map((res) => (res && Array.isArray(res.data) ? res.data : [])),
      tap((list) => this.activeSeniors.set(list)),
      catchError(() => of(this.activeSeniors()))
    );
  }

  fetchAllSeniors(): Observable<SeniorAccount[]> {
    if (!this.hasBrowserOrigin() || !this.authToken()) {
      return of([]);
    }
    return this.requestWithFallback<{ success: boolean; data: SeniorAccount[] }>('GET', 'action=seniors', undefined, true).pipe(
      map((res) => (res && Array.isArray(res.data) ? res.data : [])),
      tap((list) => this.allSeniors.set(list)),
      catchError(() => of([]))
    );
  }

  createSenior(payload: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
  }): Observable<SeniorAccount> {
    return this.requestWithFallback<{ success: boolean; data: SeniorAccount }>(
      'POST',
      '',
      { action: 'create_senior', ...payload },
      true
    ).pipe(
      map((res) => res.data),
      tap(() => {
        this.fetchAllSeniors().subscribe();
        this.fetchActiveSeniors().subscribe();
      })
    );
  }

  updateSenior(payload: { seniorId: string; name: string; email: string }): Observable<SeniorAccount> {
    return this.requestWithFallback<{ success: boolean; data: SeniorAccount }>(
      'POST',
      '',
      { action: 'update_senior', ...payload },
      true
    ).pipe(
      map((res) => res.data),
      tap(() => {
        this.fetchAllSeniors().subscribe();
        this.fetchActiveSeniors().subscribe();
        this.refreshRecords().subscribe();
      })
    );
  }

  resetSeniorPassword(payload: {
    seniorId: string;
    password: string;
    confirmPassword: string;
  }): Observable<{ seniorId: string; updated: boolean }> {
    return this.requestWithFallback<{ success: boolean; data: { seniorId: string; updated: boolean } }>(
      'POST',
      '',
      { action: 'reset_senior_password', ...payload },
      true
    ).pipe(map((res) => res.data));
  }

  toggleSeniorStatus(seniorId: string, isActive: boolean): Observable<SeniorAccount> {
    return this.requestWithFallback<{ success: boolean; data: SeniorAccount }>(
      'POST',
      '',
      { action: 'toggle_senior_status', seniorId, isActive },
      true
    ).pipe(
      map((res) => res.data),
      tap(() => {
        this.fetchAllSeniors().subscribe();
        this.fetchActiveSeniors().subscribe();
      })
    );
  }

  // --- MPI Records ---
  refreshRecords(): Observable<RecordsDatabase> {
    if (!this.hasBrowserOrigin() || !this.authToken()) {
      this.records.set({});
      this.isLoading.set(false);
      return of({});
    }

    this.isLoading.set(true);
    this.lastError.set(null);

    return this.requestWithFallback<{ success: boolean; data: RecordsDatabase }>('GET', '', undefined, true).pipe(
      map((res) => (res && res.data ? res.data : {})),
      tap((db) => {
        this.records.set(db);
        this.saveToLocalCache(db);
        this.isLoading.set(false);
      }),
      catchError((err: Error) => {
        this.isLoading.set(false);
        this.lastError.set(err?.message || 'Failed to refresh records');
        if (err.message.toLowerCase().includes('session expired') || err.message.toLowerCase().includes('authentication')) {
          this.logout();
        }
        return of(this.records());
      })
    );
  }

  /**
   * Public employee MPI sheet submission (requires active seniorId).
   */
  submitSheet(record: SheetRecord): Observable<SheetRecord> {
    const employeeName = record.employeeName.trim();
    const monthYear = record.monthYear.trim().toUpperCase();
    const payload: SheetRecord & { action: string } = {
      ...record,
      action: 'submit_sheet',
      employeeName,
      monthYear,
      status: 'Pending',
      updatedAt: new Date().toISOString()
    };

    if (!this.hasBrowserOrigin()) {
      return of(payload);
    }

    return this.requestWithFallback<{ success: boolean; data: SheetRecord }>('POST', '', payload, false).pipe(
      map((res) => (res && res.data ? res.data : payload))
    );
  }

  /**
   * Authenticated review save (HR, Senior Team Lead, or assigned Regular Senior).
   */
  saveRecord(record: SheetRecord): Observable<SheetRecord> {
    const employeeName = record.employeeName.trim();
    const monthYear = record.monthYear.trim().toUpperCase();

    const updatedRecord: SheetRecord = {
      ...record,
      employeeName,
      monthYear,
      status: record.status || 'Pending',
      updatedAt: new Date().toISOString()
    };

    if (!this.hasBrowserOrigin()) {
      return of(updatedRecord);
    }

    return this.requestWithFallback<{ success: boolean; data: SheetRecord }>('POST', '', updatedRecord, true).pipe(
      map((res) => (res && res.data ? res.data : updatedRecord)),
      tap((saved) => {
        const current = { ...this.records() };
        if (!current[saved.employeeName]) {
          current[saved.employeeName] = {};
        }
        current[saved.employeeName][saved.monthYear] = saved;
        this.records.set(current);
        this.saveToLocalCache(current);
      })
    );
  }

  importRecords(raw: string | RecordsDatabase): { success: boolean; count: number; error?: string } {
    try {
      const data: RecordsDatabase = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (!data || typeof data !== 'object') {
        return { success: false, count: 0, error: 'Invalid JSON format' };
      }

      const currentDb = { ...this.records() };
      let count = 0;

      for (const emp of Object.keys(data)) {
        if (!currentDb[emp]) {
          currentDb[emp] = {};
        }
        for (const mYear of Object.keys(data[emp] || {})) {
          const incoming = data[emp][mYear];
          if (incoming && incoming.employeeName && incoming.monthYear) {
            currentDb[emp][mYear] = incoming;
            count++;
            this.saveRecord(incoming).subscribe({ error: () => {} });
          }
        }
      }

      this.records.set(currentDb);
      this.saveToLocalCache(currentDb);
      return { success: true, count };
    } catch (e: any) {
      return { success: false, count: 0, error: e?.message || 'Failed to parse JSON file' };
    }
  }

  exportRecordsJson(): string {
    return JSON.stringify(this.records(), null, 2);
  }

  getRecord(employeeName: string, monthYear: string): SheetRecord | null {
    const db = this.records();
    const emp = db[employeeName.trim()];
    if (!emp) return null;
    return emp[monthYear.trim().toUpperCase()] || null;
  }

  getAllRecordsFlat(): SheetRecord[] {
    const db = this.records();
    const list: SheetRecord[] = [];

    for (const empName of Object.keys(db)) {
      const months = db[empName];
      for (const mYear of Object.keys(months)) {
        list.push(months[mYear]);
      }
    }

    return list.sort((a, b) => {
      const tA = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const tB = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return tB - tA;
    });
  }
}
