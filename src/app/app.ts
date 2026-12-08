import { Component, HostListener, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MpiService } from './core/services/mpi.service';
import { RecordsService } from './core/services/records.service';
import { MPISheetRequest, SeniorAccount, SheetRecord, ToastMessage } from './core/models/mpi.models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnDestroy {
  private readonly mpiService = inject(MpiService);
  private readonly recordsService = inject(RecordsService);
  private readonly sanitizer = inject(DomSanitizer);

  // Active View Tab: 'generator' (/), 'review' (/review), or 'hr' (/hr)
  readonly activeTab = signal<'generator' | 'review' | 'hr'>('generator');

  // Form Fields matching MPISheetRequest
  readonly fromEmail = signal<string>('');
  readonly toEmail = signal<string>('');
  readonly projectName = signal<string>('');
  readonly employeeName = signal<string>('');
  readonly seniorName = signal<string>('');
  readonly selectedSeniorId = signal<string>('');
  readonly monthYear = signal<string>(this.getDefaultMonthYear());
  readonly date = signal<string>(this.getInitialDate());
  readonly seniorReview = signal<string>('');
  readonly seniorRating = signal<number | null>(null);
  readonly hrReview = signal<string>('');
  readonly hrRating = signal<number | null>(null);
  readonly extraCurricularActivity = signal<string>('');
  readonly points = signal<string>('');

  // Subject auto-generated based on Employee Name and Month/Year
  readonly isSubjectCustomized = signal<boolean>(false);
  readonly subject = signal<string>('');

  // Loading States
  readonly isLoadingPreview = signal<boolean>(false);
  readonly isSubmitting = signal<boolean>(false);
  readonly isSavingReview = signal<boolean>(false);
  readonly isSavingHrReview = signal<boolean>(false);

  // PDF Preview State
  readonly isPreviewModalOpen = signal<boolean>(false);
  readonly previewMode = signal<'sheet' | 'pdf'>('pdf');
  readonly pdfBlob = signal<Blob | null>(null);
  readonly pdfRawUrl = signal<string | null>(null);
  readonly pdfSafeUrl = signal<SafeResourceUrl | null>(null);
  readonly pdfDataUrl = signal<SafeResourceUrl | null>(null);
  readonly pdfFileSize = signal<string>('');
  readonly pdfGeneratedAt = signal<Date | null>(null);

  // Toast Notifications
  readonly toasts = signal<ToastMessage[]>([]);

  // --- Team Lead Review Workspace Signals ---
  readonly reviewSearchTerm = signal<string>('');
  readonly reviewMonthFilter = signal<string>('ALL');
  readonly reviewSeniorFilter = signal<string>('ALL');
  readonly reviewStatusFilter = signal<'ALL' | 'Pending' | 'TL_Reviewed' | 'Reviewed'>('ALL');
  readonly selectedRecord = signal<SheetRecord | null>(null);

  // Editing state inside Team Lead review drawer
  readonly reviewEditingLeadComments = signal<string>('');
  readonly reviewEditingLeadRating = signal<number | null>(null);
  readonly reviewEditingHrComments = signal<string>('');
  readonly reviewEditingHrRating = signal<number | null>(null);
  readonly reviewEditingStatus = signal<'Pending' | 'TL_Reviewed' | 'Reviewed'>('TL_Reviewed');

  // --- Role-Based Authentication Signals ---
  readonly currentUser = this.recordsService.currentUser;
  readonly activeSeniors = this.recordsService.activeSeniors;
  readonly allSeniors = this.recordsService.allSeniors;
  readonly isAuthenticated = computed(() => !!this.currentUser());
  readonly isHrRole = computed(() => this.currentUser()?.role === 'HR');
  readonly isSeniorTeamLeadRole = computed(() => this.currentUser()?.role === 'SENIOR_TEAM_LEAD');
  readonly isRegularSeniorRole = computed(() => this.currentUser()?.role === 'REGULAR_SENIOR');
  readonly canAccessReviewWorkspace = computed(() => !!this.currentUser());
  readonly canAccessHrWorkspace = computed(() => this.currentUser()?.role === 'HR');
  readonly isReviewUnlocked = this.canAccessReviewWorkspace;
  readonly isHrUnlocked = this.canAccessHrWorkspace;

  readonly loginEmail = signal<string>('');
  readonly loginPassword = signal<string>('');
  readonly isLoggingIn = signal<boolean>(false);
  readonly loginErrorMessage = signal<string | null>(null);

  // --- HR Review Workspace Signals ---
  readonly hrSearchTerm = signal<string>('');
  readonly hrMonthFilter = signal<string>('ALL');
  readonly hrSeniorFilter = signal<string>('ALL');
  readonly hrStatusFilter = signal<'ALL' | 'TL_Reviewed' | 'Pending' | 'Reviewed'>('ALL');
  readonly selectedHrRecord = signal<SheetRecord | null>(null);

  // Editing state inside HR review drawer
  readonly hrEditingComments = signal<string>('');
  readonly hrEditingRating = signal<number | null>(null);
  readonly hrEditingStatus = signal<'TL_Reviewed' | 'Reviewed'>('Reviewed');

  // --- HR Senior Account Management Signals ---
  readonly showSeniorManagement = signal<boolean>(true);
  readonly newSeniorName = signal<string>('');
  readonly newSeniorEmail = signal<string>('');
  readonly newSeniorPassword = signal<string>('');
  readonly newSeniorConfirmPassword = signal<string>('');
  readonly isCreatingSenior = signal<boolean>(false);
  readonly seniorMgmtError = signal<string | null>(null);

  readonly editingSenior = signal<SeniorAccount | null>(null);
  readonly editSeniorName = signal<string>('');
  readonly editSeniorEmail = signal<string>('');
  readonly isUpdatingSenior = signal<boolean>(false);

  readonly resettingSenior = signal<SeniorAccount | null>(null);
  readonly resetPasswordValue = signal<string>('');
  readonly resetConfirmPasswordValue = signal<string>('');
  readonly isResettingPassword = signal<boolean>(false);

  constructor() {
    this.subject.set(this.getComputedSubject());

    if (this.currentUser()?.role === 'HR' || this.currentUser()?.role === 'SENIOR_TEAM_LEAD') {
      this.recordsService.fetchAllSeniors().subscribe();
    }

    // Check initial URL route (/review or /hr or #/review or #/hr)
    if (typeof window !== 'undefined') {
      const checkRoute = () => {
        const p = (window.location.pathname || '').toLowerCase();
        const h = (window.location.hash || '').toLowerCase();
        if (p.startsWith('/hr') || h.includes('hr')) {
          this.activeTab.set('hr');
        } else if (p.startsWith('/review') || h.includes('review')) {
          this.activeTab.set('review');
        } else {
          this.activeTab.set('generator');
        }
      };

      checkRoute();
      window.addEventListener('popstate', checkRoute);
      window.addEventListener('hashchange', checkRoute);
    }

    // Lock body scrolling when modal is open to ensure pure mobile viewport coverage
    effect(() => {
      if (typeof document !== 'undefined') {
        if (this.isPreviewModalOpen()) {
          document.body.classList.add('modal-open');
        } else {
          document.body.classList.remove('modal-open');
        }
      }
    });
  }

  // --- Computed Values for Generator ---
  readonly pointsCount = computed(() => {
    const text = this.points().trim();
    if (!text) return 0;
    return text.split(/\r?\n/).filter(line => line.trim().length > 0).length;
  });

  readonly pointsPageInfo = computed(() => {
    const raw = this.points().trim();
    if (!raw) {
      return { count: 0, estimatedPages: 0, isFull: false, label: '', badgeClass: '' };
    }

    const allLines = raw.split(/\r?\n/);
    const nonEmptyLines = allLines.map(p => p.trim()).filter(p => p.length > 0);
    const count = nonEmptyLines.length;

    // Line capacity model based on 527pt box width (~105 chars per line):
    // Page 1 has 522pt usable height (~45 lines)
    // Page 2 has 735pt usable height (~64 lines)
    // Total 2 pages = ~109 lines
    let totalLines = 0;
    for (const rawLine of allLines) {
      const trimmed = rawLine.trim();
      if (trimmed.length === 0) {
        totalLines += 1;
        continue;
      }
      const clean = trimmed.replace(/^(\d+[\.\)\-:]|\*|\-|•|▪|–)\s*/, '').trim();
      const ptLines = Math.max(1, Math.ceil(clean.length / 105));
      totalLines += ptLines;
    }

    const effectiveLines = totalLines + (count * 0.3); // account for 3.5pt gap between points

    if (effectiveLines <= 45) {
      return {
        count,
        estimatedPages: 1,
        isFull: false,
        label: `${count} ${count === 1 ? 'point' : 'points'} • Page 1`,
        badgeClass: 'page1'
      };
    } else if (effectiveLines <= 109) {
      return {
        count,
        estimatedPages: 2,
        isFull: false,
        label: `${count} points • Page 2`,
        badgeClass: 'page2'
      };
    } else {
      return {
        count,
        estimatedPages: 2,
        isFull: true,
        label: `${count} points • ⚠️ 2 Pages Full (Max Limit)`,
        badgeClass: 'full'
      };
    }
  });

  readonly pointsList = computed(() => {
    const raw = this.points().trim();
    if (!raw) return [];
    return raw.split(/\r?\n/).map(p => p.trim()).filter(p => p.length > 0);
  });

  readonly maxExtraWords = 100;

  readonly extraWordsCount = computed(() => {
    const text = this.extraCurricularActivity().trim();
    if (!text) return 0;
    return text.split(/\s+/).filter(w => w.length > 0).length;
  });

  readonly isExtraLimitExceeded = computed(() => {
    return this.extraWordsCount() > this.maxExtraWords;
  });

  readonly currentMonthYearDisplay = computed(() => {
    return this.monthYear().trim() || this.getDefaultMonthYear();
  });

  readonly targetFilename = computed(() => {
    const name = (this.employeeName().trim() || 'Sheet').replace(/[^a-zA-Z0-9_-]/g, '_');
    const period = this.currentMonthYearDisplay().replace(/\s+/g, '_');
    return `MPI_${name}_${period}.pdf`;
  });

  // --- Computed Values for Team Lead / HR Workspaces ---
  readonly recordsList = computed(() => {
    const all = this.recordsService.getAllRecordsFlat();
    const user = this.currentUser();
    if (!user) return [];
    if (user.role === 'REGULAR_SENIOR') {
      return all.filter(r => !!user.seniorId && r.seniorId === user.seniorId);
    }
    return all;
  });

  readonly selectedSeniorName = computed(() => {
    const id = this.selectedSeniorId().trim();
    if (!id) return '';
    return this.activeSeniors().find(s => s.seniorId === id)?.name || '';
  });

  readonly seniorFilterOptions = computed(() => {
    const map = new Map<string, string>();
    for (const s of this.activeSeniors()) {
      if (s.seniorId && s.name) map.set(s.seniorId, s.name);
    }
    for (const s of this.allSeniors()) {
      if (s.seniorId && s.name) map.set(s.seniorId, s.name);
    }
    for (const r of this.recordsList()) {
      if (r.seniorId && !map.has(r.seniorId)) {
        map.set(r.seniorId, r.seniorName || r.seniorId);
      }
    }
    return Array.from(map.entries())
      .map(([seniorId, name]) => ({ seniorId, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  readonly seniorWiseStats = computed(() => {
    const user = this.currentUser();
    if (!user || user.role === 'REGULAR_SENIOR') return [];
    const statsMap = new Map<string, { seniorId: string; seniorName: string; total: number; pending: number; tlReviewed: number; reviewed: number }>();

    for (const s of this.activeSeniors()) {
      if (s.seniorId) {
        statsMap.set(s.seniorId, {
          seniorId: s.seniorId,
          seniorName: s.name,
          total: 0,
          pending: 0,
          tlReviewed: 0,
          reviewed: 0
        });
      }
    }

    for (const s of this.allSeniors()) {
      statsMap.set(s.seniorId, {
        seniorId: s.seniorId,
        seniorName: s.name,
        total: 0,
        pending: 0,
        tlReviewed: 0,
        reviewed: 0
      });
    }

    for (const r of this.recordsList()) {
      const key = r.seniorId || 'UNASSIGNED';
      const label = r.seniorName || (r.seniorId ? r.seniorId : 'Unassigned (Legacy)');
      if (!statsMap.has(key)) {
        statsMap.set(key, { seniorId: key, seniorName: label, total: 0, pending: 0, tlReviewed: 0, reviewed: 0 });
      }
      const entry = statsMap.get(key)!;
      entry.total++;
      if (r.status === 'Reviewed') entry.reviewed++;
      else if (r.status === 'TL_Reviewed') entry.tlReviewed++;
      else entry.pending++;
    }

    return Array.from(statsMap.values()).filter(s => s.total > 0 || s.seniorId !== 'UNASSIGNED');
  });

  readonly availableMonths = computed(() => {
    const list = this.recordsList();
    const set = new Set<string>();
    for (const r of list) {
      if (r.monthYear) set.add(r.monthYear);
    }
    return Array.from(set);
  });

  readonly pendingReviewCount = computed(() => {
    return this.recordsList().filter(r => r.status === 'Pending').length;
  });

  readonly tlReviewedCount = computed(() => {
    return this.recordsList().filter(r => r.status === 'TL_Reviewed').length;
  });

  readonly reviewedCount = computed(() => {
    return this.recordsList().filter(r => r.status === 'Reviewed').length;
  });

  readonly pendingHrReviewCount = computed(() => {
    return this.recordsList().filter(r => r.status === 'TL_Reviewed' || (!!r.teamLeadRating && r.status !== 'Reviewed')).length;
  });

  readonly filteredRecords = computed(() => {
    const all = this.recordsList();
    const search = this.reviewSearchTerm().trim().toLowerCase();
    const month = this.reviewMonthFilter();
    const senior = this.reviewSeniorFilter();
    const status = this.reviewStatusFilter();

    return all.filter(r => {
      const matchSearch =
        !search ||
        r.employeeName.toLowerCase().includes(search) ||
        (r.seniorName || '').toLowerCase().includes(search) ||
        r.points.toLowerCase().includes(search);
      const matchMonth = month === 'ALL' || r.monthYear === month;
      const matchSenior = senior === 'ALL' || r.seniorId === senior;
      const matchStatus = status === 'ALL' || r.status === status;
      return matchSearch && matchMonth && matchSenior && matchStatus;
    });
  });

  readonly filteredHrRecords = computed(() => {
    const all = this.recordsList();
    const search = this.hrSearchTerm().trim().toLowerCase();
    const month = this.hrMonthFilter();
    const senior = this.hrSeniorFilter();
    const status = this.hrStatusFilter();

    return all.filter(r => {
      const matchSearch =
        !search ||
        r.employeeName.toLowerCase().includes(search) ||
        (r.seniorName || '').toLowerCase().includes(search) ||
        r.points.toLowerCase().includes(search);
      const matchMonth = month === 'ALL' || r.monthYear === month;
      const matchSenior = senior === 'ALL' || r.seniorId === senior;
      const matchStatus = status === 'ALL' || r.status === status;
      return matchSearch && matchMonth && matchSenior && matchStatus;
    });
  });

  // --- Navigation Switcher ---
  setTab(tab: 'generator' | 'review' | 'hr'): void {
    this.activeTab.set(tab);
    if (typeof window !== 'undefined' && window.history) {
      const targetUrl = tab === 'hr' ? '/hr' : (tab === 'review' ? '/review' : '/');
      if (window.location.pathname !== targetUrl) {
        window.history.pushState(null, '', targetUrl);
      }
    }
    if (tab === 'generator') {
      this.recordsService.fetchActiveSeniors().subscribe();
    }
    if (tab === 'review' && this.canAccessReviewWorkspace()) {
      this.recordsService.refreshRecords().subscribe();
      if (this.isHrRole() || this.isSeniorTeamLeadRole()) {
        this.recordsService.fetchAllSeniors().subscribe();
      }
    }
    if (tab === 'hr' && this.canAccessHrWorkspace()) {
      this.recordsService.refreshRecords().subscribe();
      this.recordsService.fetchAllSeniors().subscribe();
    }
  }

  getDefaultMonthYear(): string {
    const now = new Date();
    const monthNames = [
      'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
      'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
    ];
    return `${monthNames[now.getMonth()]} ${now.getFullYear()}`;
  }

  onMonthYearChange(val: string): void {
    this.monthYear.set(val);
    if (!this.isSubjectCustomized()) {
      this.subject.set(this.getComputedSubject());
    }
  }

  readonly lastDateOfMonthDisplay = computed(() => {
    const raw = this.date();
    if (!raw) return '';
    try {
      const parts = raw.split('-');
      if (parts.length === 3) {
        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10);
        const lastDay = new Date(year, month, 0).getDate();
        const monthNames = [
          'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
          'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'
        ];
        const dayStr = String(lastDay).padStart(2, '0');
        return `${dayStr} ${monthNames[month - 1]} ${year}`;
      }
    } catch {}
    return '';
  });

  readonly isFormValid = computed(() => {
    return this.isValidEmail(this.fromEmail()) &&
           this.isValidEmail(this.toEmail()) &&
           this.points().trim().length > 0 &&
           this.extraCurricularActivity().trim().length > 0;
  });

  ngOnDestroy(): void {
    if (typeof document !== 'undefined') {
      document.body.classList.remove('modal-open');
    }
    this.cleanUpPdfUrl();
  }

  getComputedSubject(): string {
    const name = this.employeeName ? this.employeeName().trim() : '';
    const month = this.currentMonthYearDisplay();
    return name ? `MPI ${name} ${month}` : `MPI ${month}`;
  }

  onEmployeeNameChange(name: string): void {
    this.employeeName.set(name);
    if (!this.isSubjectCustomized()) {
      this.subject.set(this.getComputedSubject());
    }
  }

  onSubjectChange(val: string): void {
    this.subject.set(val);
    const computed = this.getComputedSubject();
    this.isSubjectCustomized.set(val.trim().length > 0 && val.trim() !== computed);
  }

  @HostListener('window:keydown.escape')
  handleEscapeKey(): void {
    if (this.isPreviewModalOpen()) {
      this.closePreviewModal();
    }
  }

  // --- Generator Action: Submit Sheet to records.json ---
  onSubmitSheetForReview(): void {
    const empName = this.employeeName().trim();
    const pts = this.points().trim();
    const extra = this.extraCurricularActivity().trim();

    if (!empName) {
      this.addToast('error', 'Validation Error', 'Please enter your Employee Name before submitting.');
      return;
    }
    if (!pts) {
      this.addToast('error', 'Validation Error', 'MPI Sheet Points cannot be empty.');
      return;
    }
    if (this.pointsPageInfo().isFull) {
      this.addToast('error', 'Limit Reached', 'Points exceed the 2-page limit. Please reduce points to fit within 2 pages.');
      return;
    }
    if (!extra) {
      this.addToast('error', 'Validation Error', 'Extraordinary contributions cannot be empty.');
      return;
    }
    if (this.isExtraLimitExceeded()) {
      this.addToast('error', 'Limit Reached', 'Extraordinary points exceed the limit (max 100 words). Please shorten it.');
      return;
    }
    const seniorId = this.selectedSeniorId().trim();
    if (!seniorId) {
      this.addToast('error', 'Validation Error', 'Please select a Senior Name before submitting.');
      return;
    }

    this.isSubmitting.set(true);

    const record: SheetRecord = {
      employeeName: empName,
      monthYear: this.currentMonthYearDisplay(),
      seniorId,
      seniorName: this.selectedSeniorName(),
      points: pts,
      extraCurricularActivity: this.extraCurricularActivity().trim(),
      teamLeadReview: this.seniorReview().trim(),
      teamLeadRating: this.seniorRating(),
      hrReview: this.hrReview().trim(),
      hrRating: this.hrRating(),
      status: 'Pending',
      updatedAt: new Date().toISOString()
    };

    this.recordsService.submitSheet(record).subscribe({
      next: () => {
        this.isSubmitting.set(false);
        this.resetFormFields();
        this.addToast(
          'success',
          'Sheet Submitted to Records!',
          `Saved into records.json for ${empName} (${record.monthYear}) with status Pending Review.`
        );
      },
      error: (err: Error) => {
        this.isSubmitting.set(false);
        this.addToast('error', 'Submission Failed', err.message);
      }
    });
  }

  // --- Team Lead Review Actions ---
  selectRecordForReview(record: SheetRecord): void {
    this.selectedRecord.set(record);
    this.reviewEditingLeadComments.set(record.teamLeadReview || '');
    this.reviewEditingLeadRating.set(record.teamLeadRating ?? null);
    this.reviewEditingHrComments.set(record.hrReview || '');
    this.reviewEditingHrRating.set(record.hrRating ?? null);
    this.reviewEditingStatus.set('Reviewed');
  }

  closeRecordReview(): void {
    this.selectedRecord.set(null);
  }

  setLeadRating(rating: number): void {
    this.reviewEditingLeadRating.set(rating);
  }

  saveTeamLeadReview(): void {
    const current = this.selectedRecord();
    if (!current) return;

    this.isSavingReview.set(true);

    // If HR already reviewed, keep 'Reviewed'; otherwise transition to 'TL_Reviewed' so HR can take over
    const newStatus = (current.hrReview && current.hrRating !== null) ? 'Reviewed' : 'TL_Reviewed';

    const updatedRecord: SheetRecord = {
      ...current,
      teamLeadReview: this.reviewEditingLeadComments().trim(),
      teamLeadRating: this.reviewEditingLeadRating(),
      hrReview: current.hrReview || '',
      hrRating: current.hrRating ?? null,
      status: newStatus,
      updatedAt: new Date().toISOString()
    };

    this.recordsService.saveRecord(updatedRecord).subscribe({
      next: (saved) => {
        this.isSavingReview.set(false);
        this.closeRecordReview();
        this.addToast(
          'success',
          'Team Lead Review Saved!',
          `Updated record for ${saved.employeeName} (${saved.monthYear}) with rating ${saved.teamLeadRating ?? '-'}/10. Forwarded to HR review.`
        );
      },
      error: (err: Error) => {
        this.isSavingReview.set(false);
        this.addToast('error', 'Save Failed', err.message);
      }
    });
  }

  // --- HR Review Actions ---
  selectRecordForHrReview(record: SheetRecord): void {
    this.selectedHrRecord.set(record);
    this.hrEditingComments.set(record.hrReview || '');
    this.hrEditingRating.set(record.hrRating ?? null);
    this.hrEditingStatus.set('Reviewed');
  }

  closeHrRecordReview(): void {
    this.selectedHrRecord.set(null);
  }

  setHrRating(rating: number): void {
    this.hrEditingRating.set(rating);
  }

  saveHrReview(): void {
    const current = this.selectedHrRecord();
    if (!current) return;

    this.isSavingHrReview.set(true);

    const updatedRecord: SheetRecord = {
      ...current,
      hrReview: this.hrEditingComments().trim(),
      hrRating: this.hrEditingRating(),
      status: this.hrEditingStatus() || 'Reviewed',
      updatedAt: new Date().toISOString()
    };

    this.recordsService.saveRecord(updatedRecord).subscribe({
      next: (saved) => {
        this.isSavingHrReview.set(false);
        this.closeHrRecordReview();
        this.addToast(
          'success',
          'HR Review Finalized!',
          `Updated record for ${saved.employeeName} (${saved.monthYear}) with HR rating ${saved.hrRating ?? '-'}/10.`
        );
      },
      error: (err: Error) => {
        this.isSavingHrReview.set(false);
        this.addToast('error', 'Save Failed', err.message);
      }
    });
  }

  // --- Role-Based Authentication Actions ---
  onLogin(): void {
    const email = this.loginEmail().trim();
    const password = this.loginPassword();

    if (!email || !password) {
      this.loginErrorMessage.set('Please enter both Username / Email and Password.');
      return;
    }

    this.isLoggingIn.set(true);
    this.loginErrorMessage.set(null);

    this.recordsService.login(email, password).subscribe({
      next: (res) => {
        this.isLoggingIn.set(false);
        if (res.success && res.user) {
          this.loginEmail.set('');
          this.loginPassword.set('');
          this.loginErrorMessage.set(null);
          this.addToast('success', 'Signed In', `Welcome, ${res.user.name}`);
          this.recordsService.refreshRecords().subscribe();
          if (res.user.role === 'HR' || res.user.role === 'SENIOR_TEAM_LEAD') {
            this.recordsService.fetchAllSeniors().subscribe();
          }
          if (res.user.role === 'HR' && this.activeTab() !== 'review') {
            this.setTab('hr');
          }
        } else {
          this.loginErrorMessage.set(res.error || 'Invalid username/email or password.');
          this.addToast('error', 'Authentication Failed', this.loginErrorMessage()!);
        }
      },
      error: (err: Error) => {
        this.isLoggingIn.set(false);
        this.loginErrorMessage.set(err.message || 'Login failed. Please try again.');
      }
    });
  }

  logout(): void {
    this.recordsService.logout();
    this.selectedRecord.set(null);
    this.selectedHrRecord.set(null);
    this.reviewSeniorFilter.set('ALL');
    this.hrSeniorFilter.set('ALL');
    this.loginEmail.set('');
    this.loginPassword.set('');
    this.loginErrorMessage.set(null);
    this.addToast('info', 'Logged Out', 'Your session has been securely ended.');
  }

  // --- HR Senior Account Management Actions ---
  toggleSeniorManagement(): void {
    this.showSeniorManagement.update(v => !v);
  }

  onCreateSenior(): void {
    if (!this.isHrRole()) return;
    const name = this.newSeniorName().trim();
    const email = this.newSeniorEmail().trim();
    const password = this.newSeniorPassword();
    const confirmPassword = this.newSeniorConfirmPassword();

    this.seniorMgmtError.set(null);
    if (!name || !email || !password || !confirmPassword) {
      this.seniorMgmtError.set('All senior account fields are required.');
      return;
    }
    if (!this.isValidEmail(email)) {
      this.seniorMgmtError.set('Please enter a valid email address (any provider or custom domain).');
      return;
    }
    if (password.length < 6) {
      this.seniorMgmtError.set('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      this.seniorMgmtError.set('Password and Confirm Password do not match.');
      return;
    }

    this.isCreatingSenior.set(true);
    this.recordsService.createSenior({ name, email, password, confirmPassword }).subscribe({
      next: (created) => {
        this.isCreatingSenior.set(false);
        this.newSeniorName.set('');
        this.newSeniorEmail.set('');
        this.newSeniorPassword.set('');
        this.newSeniorConfirmPassword.set('');
        this.addToast('success', 'Senior Account Created', `${created.name} (${created.seniorId}) added.`);
      },
      error: (err: Error) => {
        this.isCreatingSenior.set(false);
        this.seniorMgmtError.set(err.message || 'Failed to create senior account.');
        this.addToast('error', 'Creation Failed', this.seniorMgmtError()!);
      }
    });
  }

  startEditSenior(senior: SeniorAccount): void {
    this.editingSenior.set(senior);
    this.editSeniorName.set(senior.name);
    this.editSeniorEmail.set(senior.email || '');
  }

  cancelEditSenior(): void {
    this.editingSenior.set(null);
    this.editSeniorName.set('');
    this.editSeniorEmail.set('');
  }

  onSaveEditSenior(): void {
    const target = this.editingSenior();
    if (!target || !this.isHrRole()) return;
    const name = this.editSeniorName().trim();
    const email = this.editSeniorEmail().trim();
    if (!name || !this.isValidEmail(email)) {
      this.addToast('error', 'Validation Error', 'Senior Name and a valid Email Address are required.');
      return;
    }

    this.isUpdatingSenior.set(true);
    this.recordsService.updateSenior({ seniorId: target.seniorId, name, email }).subscribe({
      next: (updated) => {
        this.isUpdatingSenior.set(false);
        this.cancelEditSenior();
        this.addToast('success', 'Senior Updated', `Updated details for ${updated.name}.`);
      },
      error: (err: Error) => {
        this.isUpdatingSenior.set(false);
        this.addToast('error', 'Update Failed', err.message);
      }
    });
  }

  startResetPassword(senior: SeniorAccount): void {
    this.resettingSenior.set(senior);
    this.resetPasswordValue.set('');
    this.resetConfirmPasswordValue.set('');
  }

  cancelResetPassword(): void {
    this.resettingSenior.set(null);
    this.resetPasswordValue.set('');
    this.resetConfirmPasswordValue.set('');
  }

  onSaveResetPassword(): void {
    const target = this.resettingSenior();
    if (!target || !this.isHrRole()) return;
    const password = this.resetPasswordValue();
    const confirmPassword = this.resetConfirmPasswordValue();
    if (password.length < 6) {
      this.addToast('error', 'Validation Error', 'New password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      this.addToast('error', 'Validation Error', 'Passwords do not match.');
      return;
    }

    this.isResettingPassword.set(true);
    this.recordsService.resetSeniorPassword({ seniorId: target.seniorId, password, confirmPassword }).subscribe({
      next: () => {
        this.isResettingPassword.set(false);
        this.cancelResetPassword();
        this.addToast('success', 'Password Reset', `Password updated for ${target.name}.`);
      },
      error: (err: Error) => {
        this.isResettingPassword.set(false);
        this.addToast('error', 'Reset Failed', err.message);
      }
    });
  }

  onToggleSeniorStatus(senior: SeniorAccount): void {
    if (!this.isHrRole()) return;
    const nextState = !senior.isActive;
    this.recordsService.toggleSeniorStatus(senior.seniorId, nextState).subscribe({
      next: (updated) => {
        this.addToast(
          'info',
          updated.isActive ? 'Senior Activated' : 'Senior Deactivated',
          `${updated.name} is now ${updated.isActive ? 'Active' : 'Inactive'}.`
        );
      },
      error: (err: Error) => {
        this.addToast('error', 'Status Update Failed', err.message);
      }
    });
  }

  private populateFormFromRecord(record: SheetRecord): void {
    this.cleanUpPdfUrl();
    this.employeeName.set(record.employeeName);
    this.monthYear.set(record.monthYear);
    this.points.set(record.points);
    this.extraCurricularActivity.set(record.extraCurricularActivity || '');

    const tlSelected = this.selectedRecord();
    const isSameTlRecord =
      !!tlSelected &&
      tlSelected.employeeName === record.employeeName &&
      tlSelected.monthYear === record.monthYear;
    const hrSelected = this.selectedHrRecord();
    const isSameHrRecord =
      !!hrSelected &&
      hrSelected.employeeName === record.employeeName &&
      hrSelected.monthYear === record.monthYear;

    this.seniorReview.set(isSameTlRecord ? (this.reviewEditingLeadComments() || record.teamLeadReview || '') : (record.teamLeadReview || ''));
    this.seniorRating.set(isSameTlRecord ? (this.reviewEditingLeadRating() ?? record.teamLeadRating ?? null) : (record.teamLeadRating ?? null));
    this.hrReview.set(isSameHrRecord ? (this.hrEditingComments() || record.hrReview || '') : (record.hrReview || ''));
    this.hrRating.set(isSameHrRecord ? (this.hrEditingRating() ?? record.hrRating ?? null) : (record.hrRating ?? null));
  }

  previewRecordPdf(record: SheetRecord): void {
    this.populateFormFromRecord(record);
    this.onPreviewPdf();
  }

  downloadRecordPdf(record: SheetRecord): void {
    this.populateFormFromRecord(record);
    this.onDownloadPdf(false);
  }

  refreshRecords(): void {
    this.recordsService.refreshRecords().subscribe({
      next: () => {
        this.addToast('info', 'Records Refreshed', 'Loaded latest employee sheets from records.json');
      }
    });
  }

  exportRecordsJson(): void {
    const jsonStr = this.recordsService.exportRecordsJson();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'records.json';
    link.click();
    URL.revokeObjectURL(url);
    this.addToast('success', 'Records Exported', 'Downloaded records.json backup file');
  }

  importRecordsFromJsonFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (!input.files || input.files.length === 0) return;
    const file = input.files[0];
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = reader.result as string;
        const res = this.recordsService.importRecords(text);
        if (res.success) {
          this.addToast('success', 'Records Imported', `Successfully imported ${res.count} record(s) from ${file.name}`);
        } else {
          this.addToast('error', 'Import Failed', res.error || 'Invalid file format');
        }
      } catch (err: any) {
        this.addToast('error', 'Import Error', err.message);
      } finally {
        input.value = '';
      }
    };
    reader.readAsText(file);
  }

  // --- Standard Actions ---
  onPreviewPdf(): void {
    if (!this.validatePreview()) {
      return;
    }

    this.isLoadingPreview.set(true);

    const request: MPISheetRequest = this.buildRequestPayload();

    this.mpiService.previewPdf(request).subscribe({
      next: (blob: Blob) => {
        this.isLoadingPreview.set(false);
        this.updatePdfPreview(blob);
        this.isPreviewModalOpen.set(true);
        this.addToast('success', 'Preview Ready', 'MPI Sheet preview opened.');
      },
      error: (err: Error) => {
        this.isLoadingPreview.set(false);
        this.addToast('error', 'Preview Failed', err.message);
      }
    });
  }

  closePreviewModal(): void {
    this.isPreviewModalOpen.set(false);
  }

  private buildRequestPayload(): MPISheetRequest {
    return {
      fromEmail: '',
      toEmail: '',
      subject: this.subject().trim() || this.getComputedSubject(),
      projectName: '',
      employeeName: this.employeeName().trim(),
      seniorName: this.selectedSeniorName(),
      seniorId: this.selectedSeniorId().trim(),
      date: this.monthYear().trim() || this.getDefaultMonthYear(),
      seniorReview: this.seniorReview().trim(),
      seniorRating: this.seniorRating(),
      hrReview: this.hrReview().trim(),
      hrRating: this.hrRating(),
      extraCurricularActivity: this.extraCurricularActivity().trim(),
      points: this.points().trim()
    };
  }

  onDownloadPdf(useCachedPreview = false): void {
    const filename = this.targetFilename();
    const rawUrl = useCachedPreview ? this.pdfRawUrl() : null;

    if (rawUrl) {
      const link = document.createElement('a');
      link.href = rawUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      this.addToast('info', 'Download Started', `Downloading ${filename}`);
      return;
    }

    if (!this.validatePreview()) return;

    this.isLoadingPreview.set(true);
    const request = this.buildRequestPayload();
    this.mpiService.previewPdf(request).subscribe({
      next: (blob) => {
        this.updatePdfPreview(blob);
        this.isLoadingPreview.set(false);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        this.addToast('success', 'PDF Downloaded', `Generated and downloaded ${filename}`);
      },
      error: (err: Error) => {
        this.isLoadingPreview.set(false);
        this.addToast('error', 'Generation Failed', err.message);
      }
    });
  }

  resetFormFields(): void {
    this.employeeName.set('');
    this.selectedSeniorId.set('');
    this.monthYear.set(this.getDefaultMonthYear());
    this.extraCurricularActivity.set('');
    this.points.set('');
    this.seniorReview.set('');
    this.seniorRating.set(null);
    this.hrReview.set('');
    this.hrRating.set(null);
    this.isSubjectCustomized.set(false);
    this.subject.set(this.getComputedSubject());
    this.isPreviewModalOpen.set(false);
    this.cleanUpPdfUrl();
  }

  clearForm(): void {
    this.resetFormFields();
    this.addToast('info', 'Form Cleared', 'All input fields cleared.');
  }

  private updatePdfPreview(blob: Blob): void {
    this.cleanUpPdfUrl();

    this.pdfBlob.set(blob);
    const objectUrl = URL.createObjectURL(blob);
    this.pdfRawUrl.set(objectUrl);
    this.pdfSafeUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(objectUrl));
    this.pdfGeneratedAt.set(new Date());

    const kb = (blob.size / 1024).toFixed(1);
    this.pdfFileSize.set(`${kb} KB`);

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64Data = (reader.result as string) + '#toolbar=0&navpanes=0&scrollbar=1';
      this.pdfDataUrl.set(this.sanitizer.bypassSecurityTrustResourceUrl(base64Data));
    };
    reader.readAsDataURL(blob);
  }

  private cleanUpPdfUrl(): void {
    const currentUrl = this.pdfRawUrl();
    if (currentUrl) {
      URL.revokeObjectURL(currentUrl);
      this.pdfRawUrl.set(null);
      this.pdfSafeUrl.set(null);
      this.pdfDataUrl.set(null);
      this.pdfBlob.set(null);
      this.pdfFileSize.set('');
    }
  }

  private validatePreview(): boolean {
    if (!this.points().trim()) {
      this.addToast('error', 'Validation Error', 'MPI Sheet Points cannot be empty.');
      return false;
    }
    if (this.pointsPageInfo().isFull) {
      this.addToast('error', 'Limit Reached', 'Points exceed the 2-page limit. Please reduce points to fit within 2 pages.');
      return false;
    }
    if (this.isExtraLimitExceeded()) {
      this.addToast('error', 'Limit Reached', 'Extraordinary points exceed the limit (max 100 words). Please shorten it.');
      return false;
    }
    return true;
  }

  isValidEmail(email: string): boolean {
    if (!email) return false;
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
    return re.test(email.trim());
  }

  addToast(type: 'success' | 'error' | 'info' | 'warning', title: string, message: string): void {
    const id = Math.random().toString(36).substring(2, 9);
    const toast: ToastMessage = {
      id,
      type,
      title,
      message,
      timestamp: new Date()
    };

    this.toasts.update(list => [toast, ...list].slice(0, 4));

    setTimeout(() => {
      this.removeToast(id);
    }, 4500);
  }

  removeToast(id: string): void {
    this.toasts.update(list => list.filter(t => t.id !== id));
  }

  cleanPointText(text: string): string {
    return (text || '').replace(/^\s*(\d+[\.\)\-:]|\*|\-|•|▪|–)\s+/, '').replace(/\s+$/, '');
  }

  private getInitialDate(): string {
    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
